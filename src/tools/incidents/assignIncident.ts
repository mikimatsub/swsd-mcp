import type { McpServer } from '@modelcontextprotocol/server';
import { AssignIncidentInput } from '../../schemas/incident.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { buildIncidentWritePayload } from '../../swsd/mappers/incident.js';
import { resolveIncidentRef } from '../../utils/idResolver.js';
import { incidentEditVerifier, incidentPath, incidentSnapshot, validateIncidentEdit, verifyIncidentWrite } from './incidentMutation.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { writeVerificationError } from '../shared/writeResult.js';
import type { ToolContext } from '../../config/toolRegistry.js';

export function registerAssignIncident(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_assign_incident',
    {
      description:
        'Assign an SWSD incident to an agent by email, set or clear its Group Assignment queue, or do both. ' +
        'Use the exact group name, or an empty group_name to clear the queue. ' +
        'Use swsd_list_users with available_for_assignment_only=true to find valid assignees. WRITE.',
      inputSchema: AssignIncidentInput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: false },
    },
    async ({ id, ...fields }) => {
      try {
        if (ctx.env.SWSD_WRITE_MODE === 'disabled') {
          return checkWriteMode(ctx, { method: 'PUT', path: incidentPath(id), action: 'assign incident' })!;
        }
        const { assignee_email, group_name } = fields;
        if (!assignee_email && group_name === undefined) return toolError('Provide assignee_email, group_name, or both.');
        validateIncidentEdit(fields);
        const { id: resolvedId } = await resolveIncidentRef(id, ctx.client);
        const payload = buildIncidentWritePayload(fields);
        const path = incidentPath(resolvedId);
        const changes = [
          ...(assignee_email ? [`assignee ${assignee_email}`] : []),
          ...(group_name === undefined ? [] : [group_name ? `Group Assignment ${group_name}` : 'clear Group Assignment']),
        ].join(', ');
        const gated = checkWriteMode(ctx, { method: 'PUT', path, body: payload,
          action: `assign incident ${resolvedId} (${changes})` });
        if (gated) return gated;
        const { body, status } = await ctx.client.put<unknown>(path, payload);
        const verify = incidentEditVerifier(fields, true);
        const incident = verify ? await verifyIncidentWrite(ctx, resolvedId, body, verify) : incidentSnapshot(body, resolvedId);
        if (!incident) return writeVerificationError(status, 'incident', 'update',
          incidentSnapshot(body, resolvedId) ?? { id: resolvedId }, 'Assignment sent, outcome unverified.',
          { incident_id: resolvedId });
        return structuredResult({ incident }, `Assigned incident ${resolvedId} (${changes}).`);
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
