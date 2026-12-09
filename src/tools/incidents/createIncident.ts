import type { McpServer } from '@modelcontextprotocol/server';
import { CreateIncidentInput } from '../../schemas/incident.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { buildIncidentWritePayload } from '../../swsd/mappers/incident.js';
import { incidentEditVerifier, incidentPath, incidentSnapshot, validateIncidentEdit, verifyIncidentWrite } from './incidentMutation.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { acknowledgedWrite, readWriteDetail, unverifiedWrite, verifiedWriteResult, verifyWrite, writeVerificationError } from '../shared/writeResult.js';
import type { ToolContext } from '../../config/toolRegistry.js';

export function registerCreateIncident(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_create_incident',
    {
      description:
        'Create a new SWSD incident. Required: `name`. Strongly recommended: `description`, ' +
        '`requester_email`, `priority`, `category_name`. The created incident\'s ID is returned ' +
        'for follow-up calls (swsd_assign_incident, swsd_add_incident_comment, etc.). ' +
        'Set Group Assignment with group_name, pair subcategory_name with category_name, and use cc for initial recipients. ' +
        'WRITE — does not retry on transient failure; the agent should verify with swsd_get_incident before retrying.' +
        ' To set tenant-specific custom field values, pass `custom_fields: [{name, value}]` — call swsd_describe_custom_fields first to discover field names and (for Dropdowns) allowed values. Validated for Text, Dropdown, Number, Checkbox, and Date types.',
      inputSchema: CreateIncidentInput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: false },
    },
    async (input) => {
      try {
        validateIncidentEdit(input, true);
        const payload = buildIncidentWritePayload(input);
        const path = '/incidents.json';
        const gated = checkWriteMode(ctx, {
          method: 'POST',
          path,
          body: payload,
          action: 'create incident',
        });
        if (gated) return gated;
        const response = await ctx.client.post<unknown>(path, payload);
        const created = incidentSnapshot(response.body);
        if (!created) return acknowledgedWrite(response.status, 'Incident creation accepted');
        const ids = { incident_id: created.id };
        const verify = incidentEditVerifier(input);
        const evidence = input.due_at === undefined ? undefined : await verifyWrite(response, 'incident', created.id,
          { due_at: input.due_at }, () => readWriteDetail(ctx.client, incidentPath(created.id), { layout: 'long' }),
          { readBack: verify !== undefined });
        const unverified = input.due_at === undefined ? undefined
          : unverifiedWrite(response, 'incident', ids, evidence, 'creation', created);
        if (unverified) return unverified;

        const incident = evidence ? incidentSnapshot(evidence.raw, created.id)
          : verify ? await verifyIncidentWrite(ctx, created.id, response.body, verify) : created;
        if (!incident || (evidence && verify && !verify(incident))) {
          return writeVerificationError(response.status, 'incident', 'creation', evidence?.identity ?? created,
            'The requested incident details could not be verified.', ids,
            `Inspect the created ticket with swsd_get_incident using id ${created.id} before retrying.`);
        }
        const name = typeof incident.name === 'string' ? incident.name : '(no name)';
        return verifiedWriteResult(
          { incident },
          `Created incident ${String(incident.id)}: ${name}`,
          evidence,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
