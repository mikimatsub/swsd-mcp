import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ToolContext } from '../../config/toolRegistry.js';
import type { SwsdClient } from '../../swsd/client.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError, SwsdHttpError } from '../../swsd/errors.js';
import { toGenericRecordSummary } from '../../swsd/mappers/record.js';
import { groupRecord, record as asRecord, unwrapRecord, wireId } from '../../swsd/recordShape.js';
import { findListItem, requireListArray } from '../../swsd/list-helper.js';
import { extractPagination } from '../../swsd/pagination.js';
import { attachmentPath, parentAttachments, readAttachmentParent } from '../../swsd/recordAttachments.js';
import { deletionReceiptMatches } from './writeResult.js';
import { ListIncidentTasksInput } from '../../schemas/task.js';
import { MAX_INCIDENT_ATTACHMENTS } from '../../schemas/attachment.js';
import { RECORD_REFERENCE_DESCRIPTION, resolveIncidentRef } from '../../utils/idResolver.js';
import { checkWriteMode } from './writeMode.js';

export const SafeDeleteInput = z.object({
  id: z.number().int().positive().describe('Record reference. See the tool description for supported IDs or numbers.'),
  confirm: z.boolean().default(false).describe('Set true only after the user confirms deletion of the previewed record.'),
  confirm_id: z.number().int().positive().optional().describe('Internal record ID from the preview, required to confirm deletion.'),
});

interface SafeDeleteConfig {
  kind: string;
  toolName: string;
  collectionPath: string;
  envelopeKey: string;
  resolveRef?: (input: number, client: SwsdClient) => Promise<{ id: number }>;
  verify?: (body: unknown, id: number) => boolean;
  verifyAfter?: true | 'group' | 'null-id' | 'category' | 'configuration-item';
  incidentAttachments?: true;
}

const retainedGroupNotice = 'SWSD retains disabled groups and keeps the same-named configuration item of type Group that it created with the group.';

// A confirmed CI delete uses at most five requests, for a total HTTP budget of 40 seconds.
const ciDeleteRequestOptions = { singleAttemptTimeoutMs: 8_000 };

async function canReadOtherConfigurationItem({ client, env }: ToolContext, collectionPath: string, key: string, id: number) {
  const path = `${collectionPath}.json`;
  const query = { page: 1, per_page: 25 };
  const list = await client.rawRequest(path, { query, ...ciDeleteRequestOptions });
  if (list.status !== 200) return false;
  const rows = requireListArray(asRecord(list.body)?.configuration_items ?? list.body);
  const collection = new URL(env.SWSD_BASE_URL.replace(/\/+$/, '') + path);
  extractPagination(list.headers, query.page, query.per_page, rows.length, collection);
  const ids = rows.map(row => wireId(unwrapRecord(row, key)?.id));
  const [controlId] = ids;
  if (controlId === undefined || ids.includes(undefined) || ids.includes(id) || new Set(ids).size !== ids.length) return false;

  const control = await client.rawRequest(`${collectionPath}/${controlId}.json`, ciDeleteRequestOptions);
  return control.status === 200 && wireId(unwrapRecord(control.body, key)?.id) === controlId;
}

async function readDeletionOutcome(ctx: ToolContext, path: string, key: string, id: number,
  mode: SafeDeleteConfig['verifyAfter'], collectionPath: string) {
  try {
    const options = { detail: true as const, ...(mode === 'configuration-item' && ciDeleteRequestOptions) };
    const { body } = await ctx.client.get(path, undefined, undefined, options);
    const row = unwrapRecord(body, key);
    if (mode === 'null-id' && row?.id === null) return 'deleted';
    if (mode === 'category' && wireId(row?.id) === id && row?.deleted === true) return 'deleted';
    if (mode === 'group') {
      const group = groupRecord(body);
      if (group?.id === id && group.isUser === false && group.raw.disabled === true) return 'disabled';
    }
  } catch (err) {
    if (err instanceof SwsdHttpError && err.status === 404) return 'deleted';
    if (mode === 'configuration-item' && err instanceof SwsdHttpError && err.status === 401 &&
        asRecord(asRecord(err.body)?.error)?.message === 'Unauthorized') {
      // A readable detail for another CI checks whether the token still has access.
      const readable = await canReadOtherConfigurationItem(ctx, collectionPath, key, id).catch(() => false);
      return readable ? 'deleted' : 'unverified-ci';
    }
  }
  return 'unverified';
}

const DeleteIncidentInput = SafeDeleteInput.extend({
  delete_attachments: z.boolean().optional()
    .describe('Preview and, after confirmation, delete the incident’s attached files before deleting the incident.'),
  confirm_attachment_ids: z.array(SafeDeleteInput.shape.id).max(MAX_INCIDENT_ATTACHMENTS).optional()
    .describe('Exact attachment_ids from the preview, including an empty array when there are no files. Required to confirm attachment cleanup.'),
});

export function registerSafeDelete(
  server: McpServer,
  ctx: ToolContext,
  { kind, toolName, collectionPath, envelopeKey, resolveRef, verify, verifyAfter, incidentAttachments }: SafeDeleteConfig,
): void {
  const operation = verifyAfter === 'group' ? 'disable' : 'delete';
  server.registerTool(
    toolName,
    {
      description:
        `DESTRUCTIVE — ${operation} an SWSD ${kind}. ` +
        (resolveRef
          ? RECORD_REFERENCE_DESCRIPTION
          : 'Requires the internal record id. ') +
        'First call without confirmation to preview the record. Ask the user to confirm, ' +
        'then re-call with confirm:true and confirm_id equal to the previewed internal id. ' +
        'Dry-run mode always previews; disabled mode blocks. Does not retry DELETE requests.' +
        (verifyAfter === 'group' ? ` ${retainedGroupNotice}` : '') +
        (incidentAttachments ? ' The preview includes the attachment count and IDs. SWSD leaves attachments behind. ' +
          'Pass delete_attachments:true in preview and confirmation and copy attachment_ids to confirm_attachment_ids.' : ''),
      inputSchema: incidentAttachments ? DeleteIncidentInput : SafeDeleteInput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: true },
    },
    async (input) => {
      try {
        // Disabled writes must be blocked even if the reference cannot be resolved.
        if (ctx.env.SWSD_WRITE_MODE === 'disabled') {
          const gated = checkWriteMode(ctx, {
            method: 'DELETE',
            path: `${collectionPath}/${String(input.id)}.json`,
            action: `${operation} ${kind} ${String(input.id)}`,
          });
          if (gated) return gated;
        }

        const { id } = resolveRef ? await resolveRef(input.id, ctx.client) : input;
        const path = `${collectionPath}/${String(id)}.json`;
        const request = { method: 'DELETE' as const, path };
        const confirmRecord = input.confirm === true && input.confirm_id === id;
        const ciOptions = verifyAfter === 'configuration-item' && confirmRecord && ctx.env.SWSD_WRITE_MODE === 'live'
          ? ciDeleteRequestOptions : undefined;
        const readOptions = verify ? { detail: true as const, ...ciOptions } : ciOptions;
        const body = incidentAttachments
          ? await readAttachmentParent(ctx.client, 'incidents', id)
          : (readOptions ? await ctx.client.get(path, undefined, undefined, readOptions) : await ctx.client.get(path)).body;
        // Accept both the existing client's flat records and the API's named envelopes.
        const raw = unwrapRecord(body, envelopeKey);
        const summary = toGenericRecordSummary(raw);
        if (!summary || !Number.isInteger(summary.id) || summary.id <= 0 || summary.id !== id || (verify && !verify(body, id))) {
          return toolError(`Could not verify ${kind} ${String(id)} from SWSD. No DELETE request was sent.`);
        }
        // Only expose the identity fields, never the raw response or its headers.
        const record = {
          id: summary.id,
          number: summary.number ?? null,
          name: summary.name,
          state: summary.state ?? null,
        };
        const gated = checkWriteMode(ctx, {
          ...request,
          action: `${operation} ${kind} ${String(id)}`,
        });
        if (gated?.isError) return gated;
        const attachments = incidentAttachments && raw ? parentAttachments(raw) : undefined;
        const deleteAttachments = 'delete_attachments' in input && input.delete_attachments === true;
        if (deleteAttachments && attachments && attachments.size > MAX_INCIDENT_ATTACHMENTS) {
          return toolError(`This incident exceeds the ${MAX_INCIDENT_ATTACHMENTS}-attachment cleanup limit. No DELETE request was sent.`);
        }
        const attachmentIds = attachments && [...attachments.keys()].sort((a, b) => a - b);
        const confirmedIds = 'confirm_attachment_ids' in input ? input.confirm_attachment_ids : undefined;
        const sameAttachments = Array.isArray(confirmedIds) && attachmentIds &&
          new Set(confirmedIds).size === confirmedIds.length &&
          confirmedIds.length === attachmentIds.length && confirmedIds.every(id => attachments?.has(id));
        if (!gated && confirmRecord && deleteAttachments && !attachments) {
          return toolError('Could not verify the incident attachments. No DELETE request was sent.');
        }
        const attachmentNotice = !incidentAttachments ? '' :
          ` ${attachments ? `Attached files: ${attachments.size}.` : 'Attachment count is unavailable.'} ` +
          (deleteAttachments ? 'The confirmed operation deletes verified attachments first.' : 'SWSD leaves attachments behind when it deletes the incident.');
        if (gated || !confirmRecord || (deleteAttachments && !sameAttachments)) {
          const hint =
            (operation === 'disable' ? 'Ask the user to confirm disabling this group, then re-call with '
              : `Ask the user to confirm deletion of this ${kind}, then re-call with `) +
            `confirm:true and confirm_id:${String(id)} (the internal id).` +
            (deleteAttachments ? attachmentIds
              ? ' Include delete_attachments:true and copy attachment_ids to confirm_attachment_ids after confirming the attached files.'
              : ' Preview the attached files again before confirming cleanup.' : '');
          return structuredResult(
            {
              ...(gated ? { dry_run: true } : { confirmation_required: true }),
              would_delete: record,
              request,
              hint,
              ...(incidentAttachments && { attachment_count: attachments?.size ?? null, attachment_ids: attachmentIds ?? null,
                delete_attachments: deleteAttachments }),
            },
            `${gated ? 'Dry run' : 'Confirmation required'}: would ${operation} ${kind} ${String(id)}: ${record.name}. ` +
              `No DELETE request was sent. ${hint}${attachmentNotice}`,
          );
        }

        if (verifyAfter === 'group' && raw?.disabled === true) {
          return structuredResult({ deleted: false, disabled: true, record, request },
            `Group ${id} is already disabled. ${retainedGroupNotice}`);
        }

        let attachment_results;
        if (deleteAttachments && attachmentIds) {
          attachment_results = [];
          for (const attachmentId of attachmentIds) {
            try {
              const receipt = await ctx.client.delete(attachmentPath(attachmentId));
              const deleted = deletionReceiptMatches(receipt.body, attachmentId);
              attachment_results.push({ id: attachmentId, deleted,
                ...(!deleted && { acknowledged: true, verified: false, error: 'SWSD returned a contradictory attachment deletion receipt.' }) });
              if (!deleted) break;
            } catch (error) {
              attachment_results.push({ id: attachmentId, deleted: false, error: mapSwsdError(error).content[0] });
            }
          }
          if (attachment_results.some(result => !result.deleted)) {
            const result = structuredResult({ deleted: false, record, request, attachment_results },
              'Deletion could not be verified for at least one attachment. The incident remains in SWSD. Check SWSD before repeating.');
            return { ...result, isError: true };
          }
        }
        try {
          const receipt = ciOptions ? await ctx.client.delete(path, ciOptions) : await ctx.client.delete(path);
          if (!deletionReceiptMatches(receipt.body, id)) {
            const result = structuredResult({ deleted: false, record, request, ...(attachment_results && { attachment_results }) },
              'SWSD returned a contradictory deletion receipt. Check SWSD before repeating the operation.');
            return { ...result, isError: true };
          }
        } catch (error) {
          if (!attachment_results) throw error;
          const result = mapSwsdError(error);
          return { ...result, structuredContent: { record, request, attachment_results } };
        }
        if (verifyAfter) {
          const outcome = await readDeletionOutcome(ctx, path, envelopeKey, id, verifyAfter, collectionPath);
          if (outcome === 'disabled') {
            return structuredResult({ deleted: false, disabled: true, record, request },
              `Disabled group ${id}. ${retainedGroupNotice}`);
          }
          if (outcome === 'unverified' || outcome === 'unverified-ci') {
            const message = outcome === 'unverified-ci'
              ? 'DELETE accepted. SWSD answered HTTP 401 for the item, but read access could not be confirmed. Check in SWSD before repeating.'
              : `SWSD acknowledged the request for ${kind} ${id}, but the resulting state could not be verified. Check SWSD before repeating.`;
            return { ...structuredResult({ deleted: false, acknowledged: true, verified: false, record, request },
              message), isError: true };
          }
        }
        return structuredResult(
          { deleted: true, record, request, ...(attachment_results && { attachment_results }) },
          `Deleted ${kind} ${String(id)}: ${record.name}`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}

interface SafeSubresourceDeleteConfig {
  kind: string;
  toolName: string;
  collection: 'comments' | 'tasks' | 'time_tracks';
  idField: 'comment_id' | 'task_id' | 'time_track_id';
  envelopeKey: 'comment' | 'task' | 'time_track';
  summarize: (raw: unknown) => ({ id: number } & Record<string, unknown>) | null;
  read?: (client: SwsdClient, incidentId: number, id: number) => Promise<{ item?: unknown; exhausted: boolean }>;
}

/** Verify a sub-record through its parent using the supported detail or collection read. */
export function registerSafeSubresourceDelete(
  server: McpServer,
  ctx: ToolContext,
  { kind, toolName, collection, idField, envelopeKey, summarize, read }: SafeSubresourceDeleteConfig,
): void {
  server.registerTool(
    toolName,
    {
      description:
        `DESTRUCTIVE — delete an SWSD incident ${kind}. ` +
        'Accepts an incident internal id (>=7 digits) or human-facing number (<=6 digits), ' +
        `and the internal ${idField}. First call without confirmation to preview the record. ` +
        'Ask the user to confirm, then re-call with confirm:true and confirm_id equal to ' +
        'the previewed sub-record id, not the incident id. Dry-run mode always previews; ' +
        'disabled mode blocks. Does not retry DELETE requests.',
      inputSchema: SafeDeleteInput.omit({ id: true }).extend({
        incident_id: ListIncidentTasksInput.shape.incident_id,
        [idField]: SafeDeleteInput.shape.id.describe(`Internal ${kind} id from the parent's list tool.`),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: true },
    },
    async (input: Record<string, unknown>) => {
      try {
        const incidentRef = input.incident_id as number;
        const id = input[idField] as number;
        if (ctx.env.SWSD_WRITE_MODE === 'disabled') {
          const gated = checkWriteMode(ctx, {
            method: 'DELETE',
            path: `/incidents/${String(incidentRef)}/${collection}/${String(id)}.json`,
            action: `delete ${kind} ${String(id)} on incident ${String(incidentRef)}`,
          });
          if (gated) return gated;
        }

        const { id: incidentId } = await resolveIncidentRef(incidentRef, ctx.client);
        const parentPath = `/incidents/${String(incidentId)}/${collection}`;
        const request = { method: 'DELETE' as const, path: `${parentPath}/${String(id)}.json` };
        const found = read ? await read(ctx.client, incidentId, id) : undefined;
        const { item, exhausted } = found
          ? { item: summarize(found.item), exhausted: found.exhausted }
          : await findListItem(ctx.client, `${parentPath}.json`, collection, envelopeKey, id, summarize);
        if (item?.id !== id) {
          return exhausted
            ? toolError(`${kind} ${id} not found on incident ${incidentId}. No DELETE request was sent.`)
            : toolError(`Could not verify ${kind} ${id} within the list page limit. No DELETE request was sent.`);
        }
        const record = { ...item, incident_id: incidentId };

        const gated = checkWriteMode(ctx, {
          ...request,
          action: `delete ${kind} ${String(id)} on incident ${String(incidentId)}`,
        });
        if (gated?.isError) return gated;
        if (gated || input.confirm !== true || input.confirm_id !== id) {
          const hint = `Ask the user to confirm deletion of this ${kind}, then re-call with ` +
            `confirm:true and confirm_id:${String(id)} (the internal sub-record id).`;
          return structuredResult(
            {
              ...(gated ? { dry_run: true } : { confirmation_required: true }),
              would_delete: record,
              request,
              hint,
            },
            `${gated ? 'Dry run' : 'Confirmation required'}: would delete ${kind} ${String(id)} on incident ${String(incidentId)}. ` +
              `No DELETE request was sent. ${hint}`,
          );
        }
        const receipt = await ctx.client.delete(request.path);
        if (!deletionReceiptMatches(receipt.body, id)) {
          return toolError('SWSD returned a contradictory deletion receipt.', 'Check SWSD before repeating the operation.');
        }
        return structuredResult(
          { deleted: true, record, request },
          `Deleted ${kind} ${String(id)} on incident ${String(incidentId)}.`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
