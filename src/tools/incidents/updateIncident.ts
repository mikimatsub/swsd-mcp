import type { McpServer } from '@modelcontextprotocol/server';
import { UpdateIncidentInput } from '../../schemas/incident.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { buildIncidentWritePayload, toIncidentDetail } from '../../swsd/mappers/incident.js';
import { resolveIncidentRef } from '../../utils/idResolver.js';
import {
  ccEdits, incidentPath, readIncidentForMerge, sameCcRecipients,
  requireUnchangedFields, validateIncidentEdit, withIncidentMerge,
} from './incidentMutation.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { readWriteDetail, unverifiedWrite, verifiedWriteResult, verifyWrite } from '../shared/writeResult.js';
import type { ToolContext } from '../../config/toolRegistry.js';

export function registerUpdateIncident(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_update_incident',
    {
      description:
        'Update an existing SWSD incident. Pass `id` and any fields to change. Only fields ' +
        'you provide are sent — others stay as-is. For state transitions prefer swsd_update_incident_state ' +
        '(safer wrapper); for assignment prefer swsd_assign_incident; for comments use swsd_add_incident_comment. ' +
        'Set Group Assignment with group_name, pair subcategory_name with category_name, and manage CC with cc and cc_remove. WRITE.' +
        ' To set tenant-specific custom field values, pass `custom_fields: [{name, value}]` — call swsd_describe_custom_fields first to discover field names and (for Dropdowns) allowed values. Validated for Text, Dropdown, Number, Checkbox, and Date types.',
      inputSchema: UpdateIncidentInput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: false },
    },
    async (input) => {
      try {
        const { id, cc, cc_remove, ...fields } = input;
        if (ctx.env.SWSD_WRITE_MODE === 'disabled') {
          return checkWriteMode(ctx, { method: 'PUT', path: incidentPath(id), action: 'update incident' })!;
        }
        validateIncidentEdit(fields);
        const merge = ccEdits(cc, cc_remove);
        const payload = buildIncidentWritePayload(fields);
        if (!merge && !Object.keys(payload.incident).length && cc === undefined && cc_remove === undefined) {
          return toolError(
            'No fields to update — provide at least one field besides id.',
            'Pass name, description, priority, category_name, subcategory_name, group_name, requester_email, cc, cc_remove, site_name, department_name, or custom_fields.',
          );
        }
        const { id: resolvedId } = await resolveIncidentRef(id, ctx.client);
        const path = incidentPath(resolvedId);
        const update = async () => {
          const before = merge ? await readIncidentForMerge(ctx, resolvedId) : undefined;
          const mergedCC = before && merge ? merge(before.cc) : undefined;
          if (mergedCC?.changed) payload.incident.cc = mergedCC.recipients;
          const changed = Object.keys(payload.incident);
          if (!changed.length) return structuredResult(
            { ...(before ? { incident: before } : {}), changed_fields: [] },
            `Incident ${resolvedId} already has the requested CC recipients. No update was needed.`,
          );

          const gated = checkWriteMode(ctx, { method: 'PUT', path, body: payload, action: `update incident ${resolvedId}` });
          if (gated) return gated;
          if (before && mergedCC?.changed) await requireUnchangedFields(ctx, before, ['cc']);
          const response = await ctx.client.put(path, payload);
          const verify = await verifyWrite(response, 'incident', resolvedId, payload.incident,
            () => readWriteDetail(ctx.client, path, { layout: 'long' }), {
              stored: (raw, field) => {
                if (field === 'subcategory') return Object.hasOwn(raw, 'subcategory') ? raw.subcategory : raw.sub_category;
                if (field === 'cc' && mergedCC) {
                  const same = sameCcRecipients(mergedCC.recipients, raw.cc);
                  return same === undefined ? undefined : same ? mergedCC.recipients : raw.cc;
                }
                return raw[field];
              },
            });
          const unverified = unverifiedWrite(response, 'Incident', { incident_id: resolvedId }, verify);
          if (unverified) return unverified;
          const incident = toIncidentDetail(verify!.raw);
          return verifiedWriteResult({ incident, changed_fields: changed }, `Updated incident ${resolvedId} (${changed.join(', ')}).`, verify);
        };
        return merge ? await withIncidentMerge(ctx, resolvedId, update) : await update();
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
