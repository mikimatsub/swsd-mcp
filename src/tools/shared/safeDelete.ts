import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ToolContext } from '../../config/toolRegistry.js';
import type { SwsdClient } from '../../swsd/client.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toGenericRecordSummary } from '../../swsd/mappers/record.js';
import { unwrapRecord } from '../../swsd/recordShape.js';
import { findListItem } from '../../swsd/list-helper.js';
import { attachmentPath, parentAttachments, readAttachmentParent } from '../../swsd/recordAttachments.js';
import { ListIncidentTasksInput } from '../../schemas/task.js';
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
  incidentAttachments?: true;
}

const DeleteIncidentInput = SafeDeleteInput.extend({
  delete_attachments: z.boolean().optional()
    .describe('Preview and, after confirmation, delete the incident’s attached files before deleting the incident.'),
});

export function registerSafeDelete(
  server: McpServer,
  ctx: ToolContext,
  { kind, toolName, collectionPath, envelopeKey, resolveRef, verify, incidentAttachments }: SafeDeleteConfig,
): void {
  server.registerTool(
    toolName,
    {
      description:
        `DESTRUCTIVE — delete an SWSD ${kind}. ` +
        (resolveRef
          ? RECORD_REFERENCE_DESCRIPTION
          : 'Requires the internal record id. ') +
        'First call without confirmation to preview the record. Ask the user to confirm, ' +
        'then re-call with confirm:true and confirm_id equal to the previewed internal id. ' +
        'Dry-run mode always previews; disabled mode blocks. Does not retry DELETE requests.' +
        (incidentAttachments ? ' The preview includes the attachment count. SWSD leaves attachments behind. ' +
          'Pass delete_attachments:true in preview and confirmation to delete them first.' : ''),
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
            action: `delete ${kind} ${String(input.id)}`,
          });
          if (gated) return gated;
        }

        const { id } = resolveRef ? await resolveRef(input.id, ctx.client) : input;
        const path = `${collectionPath}/${String(id)}.json`;
        const request = { method: 'DELETE' as const, path };
        const body = incidentAttachments
          ? await readAttachmentParent(ctx.client, 'incidents', id)
          : (verify ? await ctx.client.get(path, undefined, undefined, { detail: true }) : await ctx.client.get(path)).body;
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
          action: `delete ${kind} ${String(id)}`,
        });
        if (gated?.isError) return gated;
        const attachments = incidentAttachments && raw ? parentAttachments(raw) : undefined;
        const deleteAttachments = 'delete_attachments' in input && input.delete_attachments === true;
        const attachmentNotice = !incidentAttachments ? '' :
          ` ${attachments ? `Attached files: ${attachments.size}.` : 'Attachment count is unavailable.'} ` +
          (deleteAttachments ? 'The confirmed operation deletes verified attachments first.' : 'SWSD leaves attachments behind when it deletes the incident.');
        if (gated || input.confirm !== true || input.confirm_id !== id) {
          const hint =
            `Ask the user to confirm deletion of this ${kind}, then re-call with ` +
            `confirm:true and confirm_id:${String(id)} (the internal id).` +
            (deleteAttachments ? ' Include delete_attachments:true after confirming deletion of the attached files.' : '');
          return structuredResult(
            {
              ...(gated ? { dry_run: true } : { confirmation_required: true }),
              would_delete: record,
              request,
              hint,
              ...(incidentAttachments && { attachment_count: attachments?.size ?? null, delete_attachments: deleteAttachments }),
            },
            `${gated ? 'Dry run' : 'Confirmation required'}: would delete ${kind} ${String(id)}: ${record.name}. ` +
              `No DELETE request was sent. ${hint}${attachmentNotice}`,
          );
        }

        let attachment_results;
        if (deleteAttachments) {
          if (!attachments) return toolError('Could not verify the incident attachments. No DELETE request was sent.');
          attachment_results = [];
          for (const attachmentId of attachments.keys()) {
            try {
              await ctx.client.delete(attachmentPath(attachmentId));
              attachment_results.push({ id: attachmentId, deleted: true });
            } catch (error) {
              attachment_results.push({ id: attachmentId, deleted: false, error: mapSwsdError(error).content[0] });
            }
          }
          if (attachment_results.some(result => !result.deleted)) {
            const result = structuredResult({ deleted: false, record, request, attachment_results },
              'At least one attachment could not be deleted. The incident remains in SWSD.');
            return { ...result, isError: true };
          }
        }
        try {
          await ctx.client.delete(path);
        } catch (error) {
          if (!attachment_results) throw error;
          const result = mapSwsdError(error);
          return { ...result, structuredContent: { record, request, attachment_results } };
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
  read?: (client: SwsdClient, incidentId: number, id: number) => Promise<unknown>;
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
        const { item, exhausted } = read
          ? { item: summarize(await read(ctx.client, incidentId, id)), exhausted: true }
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
        await ctx.client.delete(request.path);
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
