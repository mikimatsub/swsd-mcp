import type { McpServer } from '@modelcontextprotocol/server';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { ListIncidentsInput } from '../../schemas/incident.js';
import { validateListFilters } from '../../schemas/listFilters.js';
import { CandidateScanOutput, IncidentListFiltersOutput, IncidentSummaryOutput } from '../../schemas/incidentOutput.js';
import { PaginationWithScopeOutput } from '../../schemas/output.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { loadUiResource } from '../../mcp/uiResources.js';
import { queryIncidents } from '../../utils/incidentQuery.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const UI_RESOURCE_URI = 'ui://swsd/incident-list.html';

export function registerListIncidents(server: McpServer, ctx: ToolContext): void {
  registerAppTool(
    server,
    'swsd_list_incidents',
    {
      description:
        'List SWSD incidents with compact summaries, structured filters and pagination. ' +
        'Group Assignment, assignee, requester and creator scopes are applied server-side. ' +
        'Unknown identities return zero matches and lookup failures return an error. ' +
        'Text uses native SWSD search unless upstream filters restrict the results. Within that scope it matches title, visible description and number on the fetched page. Page-local filters can narrow native search results. ' +
        'Exact updated cutoffs, unassigned, subcategory, origin and custom field filters also check only the fetched page. ' +
        'A candidate page can have zero matches and still have a next page. Use swsd_get_incident for full ticket details.',
      inputSchema: validateListFilters(ListIncidentsInput),
      outputSchema: z.object({
        incidents: z.array(IncidentSummaryOutput),
        pagination: PaginationWithScopeOutput,
        applied_filters: IncidentListFiltersOutput,
        scan: CandidateScanOutput,
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    async (rawInput) => {
      try {
        const { incomplete, ...result } = await queryIncidents(ctx.client, rawInput);
        const scope = result.pagination.total_scope;
        return structuredResult(result,
          `Returned ${result.incidents.length} incidents on page ${result.pagination.page}. ` +
          `Total: ${result.pagination.total ?? 'unknown'} (${scope}); ` +
          `matched total: ${result.pagination.matched_total ?? 'unknown'}.` +
          (incomplete ? ' SWSD returned incomplete results.' : ''), incomplete ? { 'swsd/incomplete': true } : undefined);
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );

  registerAppResource(
    server,
    'swsd-incident-list-ui',
    UI_RESOURCE_URI,
    { description: 'Incident list view rendered by Apps-capable hosts.' },
    () => ({
      contents: [
        {
          uri: UI_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: loadUiResource('incident-list'),
        },
      ],
    }),
  );
}
