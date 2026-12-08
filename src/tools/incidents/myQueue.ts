import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { MyQueueInput } from '../../schemas/myQueue.js';
import { validateListFilters } from '../../schemas/listFilters.js';
import { CandidateScanOutput } from '../../schemas/incidentOutput.js';
import { PaginationWithScopeOutput } from '../../schemas/output.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { requireListArray } from '../../swsd/list-helper.js';
import { emptyPagination, hasUnscannedCandidates, PageWalk, withTotalScope } from '../../swsd/pagination.js';
import { toIncidentSummary } from '../../swsd/mappers/incident.js';
import { computeSlaRisk } from '../../swsd/mappers/slaRisk.js';
import { record } from '../../swsd/recordShape.js';
import { resolveCurrentUser } from '../../utils/resolveCurrentUser.js';
import { planIncidentDates } from '../../utils/incidentDates.js';
import { verifyIncidentPredicates } from '../../utils/incidentPredicates.js';
import { assignmentParams, requireAssignmentScope, requireIncidentLabels } from '../../utils/incidentScope.js';
import { resolvePersonalGroup } from '../../utils/personalGroupResolver.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const UI_RESOURCE_URI = 'ui://swsd/incident-list.html';

const MyQueueIncidentOutput = z.object({
  id: z.number().int(),
  number: z.number().int().optional(),
  name: z.string(),
  state: z.string().optional(),
  priority: z.string().optional(),
  assignee_email: z.string().optional(),
  requester_email: z.string().optional(),
  category: z.string().optional(),
  updated_at: z.string().optional(),
  url: z.string().optional(),
  due_at: z.string().optional(),
  minutes_to_breach: z.number().int().optional(),
  risk: z.enum(['breached', 'critical', 'warning', 'ok', 'no_due_date']),
});

export function registerMyQueue(server: McpServer, ctx: ToolContext): void {
  registerAppTool(
    server,
    'swsd_my_queue',
    {
      description:
        'Work-queue view for the authenticated user (or a given assignee/group). ' +
        'Defaults to open incidents assigned to you, sorted by due_at ascending. ' +
        'Each row includes a computed SLA risk level for at-a-glance triage. ' +
        'Supports assignee_email override (verified personal group), assigned_to_group ' +
        '(Group Assignment queue), states/priorities filters, and sort_by options.',
      inputSchema: validateListFilters(MyQueueInput),
      outputSchema: z.object({
        incidents: z.array(MyQueueIncidentOutput),
        pagination: PaginationWithScopeOutput,
        applied_filters: z.record(z.string(), z.unknown()),
        assignee_email: z.string().optional()
          .describe('The email used as the assignee filter (resolved from JWT when not overridden).'),
        scan: CandidateScanOutput,
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    async (rawInput) => {
      try {
        const input = rawInput;
        const now = new Date();
        const updated = planIncidentDates(input, now);
        let resolvedEmail = input.assignee_email?.trim().toLowerCase();
        let currentUser: Record<string, unknown> | undefined;
        if (!resolvedEmail && input.assigned_to_group === undefined) {
          const resolved = await resolveCurrentUser(ctx.token, ctx.client);
          if (!resolved.ok) return toolError(resolved.message);
          resolvedEmail = resolved.me.email;
          currentUser = resolved.raw;
        }
        const assignee = resolvedEmail ? await resolvePersonalGroup(ctx.client, resolvedEmail, currentUser) : undefined;

        const params: Record<string, unknown> = {
          ...assignmentParams(input.assigned_to_group, assignee), ...updated.params,
          page: input.page, per_page: input.per_page,
          sort_by: input.sort_by ?? 'due_at', sort_order: 'ASC',
        };
        const applied_filters: Record<string, unknown> = { ...updated.dates };
        if (resolvedEmail) applied_filters.assignee_email = resolvedEmail;
        if (input.assigned_to_group !== undefined) applied_filters.assigned_to_group = input.assigned_to_group;
        if (input.states?.length) {
          params.state = input.states;
          applied_filters.states = input.states;
        }
        if (input.priorities?.length) {
          params.priority = input.priorities;
          applied_filters.priorities = input.priorities;
        }
        if (input.state_is_not?.length) {
          params.state_is_not = input.state_is_not;
          applied_filters.state_is_not = input.state_is_not;
        }

        const fallback = emptyPagination(input.page, input.per_page);
        const response = assignee === null ? undefined : await ctx.client.get<unknown>('/incidents.json', params);
        const candidates = response ? requireListArray(response.body) : [];
        const observed = response && new PageWalk(input.page).observe(input.page, response, candidates.map(row => {
          requireAssignmentScope(row, input.assigned_to_group, assignee);
          const incident = toIncidentSummary(row);
          return incident ? { id: incident.id, incident, row } : null;
        }));
        let unreadableRisk = 0;
        let unreadableUpdate = false;
        const withRisk = [];
        for (const { incident, row } of observed?.items ?? []) {
          const { match, row: current } = await verifyIncidentPredicates(ctx.client, incident.id, record(row)!, updated.cutoff, undefined,
            hydrated => {
              requireAssignmentScope(hydrated, input.assigned_to_group, assignee);
              requireIncidentLabels(hydrated, input);
            });
          unreadableUpdate ||= match === undefined;
          if (!match) continue;
          const risk = computeSlaRisk(current.due_at, current.sla_violations, 24, now);
          if (!risk) unreadableRisk++;
          else withRisk.push({ ...toIncidentSummary(current)!, ...risk });
        }

        const clientFilterApplied = assignee !== null && (updated.cutoff !== undefined || unreadableRisk > 0);
        const incomplete = observed?.incomplete || unreadableUpdate || unreadableRisk > 0;
        const pagination = observed?.pagination ?? fallback;
        const summary =
          `Queue: ${String(withRisk.length)} incident${withRisk.length === 1 ? '' : 's'} ` +
          `${resolvedEmail ? `for ${resolvedEmail} ` : ''}` +
          `from ${String(candidates.length)} candidate${candidates.length === 1 ? '' : 's'} ` +
          `on page ${String(pagination.page)}.` +
          (observed?.incomplete ? ' SWSD returned incomplete results.' : '') +
          (unreadableUpdate ? ' Some incident update times could not be verified.' : '') +
          (unreadableRisk ? ` SLA risk could not be verified for ${unreadableRisk} incidents. Use swsd_get_incident with detail_level=long for SLA details.` : '');

        return structuredResult(
          {
            incidents: withRisk.map((i) => ({
              id: i.id,
              number: i.number,
              name: i.name,
              state: i.state,
              priority: i.priority,
              assignee_email: i.assignee_email,
              requester_email: i.requester_email,
              category: i.category,
              updated_at: i.updated_at,
              url: i.url,
              due_at: i.due_at,
              minutes_to_breach: i.minutes_to_breach,
              risk: i.risk,
            })),
            pagination: observed ? withTotalScope(pagination, clientFilterApplied,
              Object.keys(applied_filters).length > 0, withRisk.length, observed.complete && !incomplete) : fallback,
            applied_filters,
            assignee_email: resolvedEmail,
            scan: {
              candidates_scanned: candidates.length,
              matches_in_page: withRisk.length,
              unscanned_candidates_remain: hasUnscannedCandidates(pagination),
              client_filter_applied: clientFilterApplied,
            },
          },
          summary,
          incomplete ? { 'swsd/incomplete': true } : undefined,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
