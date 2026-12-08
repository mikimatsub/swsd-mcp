import type { McpServer } from '@modelcontextprotocol/server';
import { CreateIncidentInput } from '../../schemas/incident.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { buildIncidentWritePayload } from '../../swsd/mappers/incident.js';
import { incidentEditVerifier, incidentSnapshot, validateIncidentEdit, verifyIncidentWrite } from './incidentMutation.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { acknowledgedWrite } from '../shared/writeResult.js';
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
        const { body, status } = await ctx.client.post<unknown>(path, payload);
        const created = incidentSnapshot(body);
        const verify = incidentEditVerifier(input);
        const incident = created && verify
          ? await verifyIncidentWrite(ctx, created.id, body, verify) : created;
        if (!incident) {
          if (created) {
            return toolError('Incident creation sent, outcome unverified.',
              'Call swsd_get_incident with id ' + created.id + ' to check the created ticket before retrying.');
          }
          return acknowledgedWrite(status, 'Incident creation accepted');
        }
        const name = typeof incident.name === 'string' ? incident.name : '(no name)';
        return structuredResult(
          { incident },
          `Created incident ${String(incident.id)}: ${name}`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
