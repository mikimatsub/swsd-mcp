import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { ListMyIncidentsInput } from '../../schemas/listMyIncidents.js';
import { validateListFilters } from '../../schemas/listFilters.js';
import { CandidateScanOutput, IncidentListFiltersOutput, IncidentSummaryOutput } from '../../schemas/incidentOutput.js';
import { PaginationWithScopeOutput } from '../../schemas/output.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { resolveCurrentUser } from '../../utils/resolveCurrentUser.js';
import { queryIncidents } from '../../utils/incidentQuery.js';
import type { ToolContext } from '../../config/toolRegistry.js';

// The incident-list resource is registered once by registerListIncidents.
const UI_RESOURCE_URI = 'ui://swsd/incident-list.html';

export function registerListMyIncidents(server: McpServer, ctx: ToolContext): void {
  registerAppTool(
    server,
    'swsd_list_my_incidents',
    {
      description:
        'List incidents for the authenticated user. role=assignee resolves your verified personal group and ' +
        'role=requester resolves your requester record. Both apply scope across all SWSD pages. ' +
        'Use assigned_to_group to add a Group Assignment queue. Text matches title, description and number on the fetched candidate page. ' +
        'A candidate page can have zero matches and still have a next page.',
      inputSchema: validateListFilters(ListMyIncidentsInput),
      outputSchema: z.object({
        incidents: z.array(IncidentSummaryOutput),
        pagination: PaginationWithScopeOutput,
        applied_filters: IncidentListFiltersOutput,
        role: z.enum(['assignee', 'requester']),
        requester_email: z.string().optional(),
        assignee_email: z.string().optional().describe('The authenticated email used to resolve the personal group.'),
        scan: CandidateScanOutput,
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    async rawInput => {
      try {
        const resolved = await resolveCurrentUser(ctx.token, ctx.client);
        if (!resolved.ok) return toolError(resolved.message);
        const { role = 'assignee', ...input } = rawInput;
        const me = resolved.me;
        if (role === 'requester' && input.requester_email && input.requester_email.toLowerCase() !== me.email.toLowerCase()) {
          return toolError('role=requester always means the authenticated user. Use swsd_list_incidents for another requester.');
        }
        const identity = role === 'requester' ? { requester_email: me.email } : { assignee_email: me.email };
        const { incomplete, ...result } = await queryIncidents(ctx.client, { ...input, ...identity },
          role === 'assignee' ? resolved.raw : undefined);
        const caveat = role === 'assignee' && me.available_for_assignment === false
          ? ' This user has available_for_assignment=false; existing assignments may still appear. For group scope, use swsd_list_incidents with assigned_to_group=<group_id>.' : '';
        return structuredResult({ ...result, role, ...identity },
          `Found ${result.incidents.length} tickets ${role === 'requester' ? 'requested by' : 'assigned to'} you (${me.email}) ` +
          `on page ${result.pagination.page}. Total: ${result.pagination.total ?? 'unknown'} (${result.pagination.total_scope}).${caveat}` +
          (incomplete ? ' SWSD returned incomplete results.' : ''), incomplete ? { 'swsd/incomplete': true } : undefined);
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
