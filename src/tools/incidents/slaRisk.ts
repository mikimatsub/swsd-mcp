import type { McpServer } from '@modelcontextprotocol/server';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { SlaRiskInput } from '../../schemas/slaRisk.js';
import { validateListFilters } from '../../schemas/listFilters.js';
import { PaginationWithScopeOutput } from '../../schemas/output.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { requireListArray } from '../../swsd/list-helper.js';
import { emptyPagination, hasUnscannedCandidates, PageWalk, withTotalScope, type PaginationMeta } from '../../swsd/pagination.js';
import { toIncidentSummary } from '../../swsd/mappers/incident.js';
import { computeSlaRisk, sortByRisk, type SlaRiskResult } from '../../swsd/mappers/slaRisk.js';
import { record } from '../../swsd/recordShape.js';
import { loadUiResource } from '../../mcp/uiResources.js';
import { planIncidentDates } from '../../utils/incidentDates.js';
import { verifyIncidentPredicates } from '../../utils/incidentPredicates.js';
import { assignmentParams, requireAssignmentScope, requireIncidentLabels } from '../../utils/incidentScope.js';
import { resolvePersonalGroup } from '../../utils/personalGroupResolver.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const UI_RESOURCE_URI = 'ui://swsd/sla-risk.html';

const SlaRiskIncidentOutput = z.object({
  id: z.number().int(),
  number: z.number().int().optional(),
  name: z.string(),
  state: z.string().optional(),
  priority: z.string().optional(),
  assignee_email: z.string().optional(),
  updated_at: z.string().optional(),
  url: z.string().optional(),
  due_at: z.string().optional(),
  minutes_to_breach: z.number().int().optional(),
  risk: z.enum(['breached', 'critical', 'warning', 'ok', 'no_due_date']),
  sla_violations: z.array(z.object({
    name: z.string().optional(),
    violation_type: z.string().optional(),
  })),
});

export function registerSlaRisk(server: McpServer, ctx: ToolContext): void {
  registerAppTool(
    server,
    'swsd_sla_risk',
    {
      description:
        'Rank the scanned open incidents by SLA breach risk. Computes a risk level ' +
        'for each incident based on due_at and sla_violations: "breached" (overdue ' +
        'or has violations), "critical" (due within 4 hours), "warning" (due within ' +
        'at_risk_within_hours), "ok", or "no_due_date". Results are sorted with ' +
        'breached first (most overdue first), then by time-to-breach ascending, ' +
        'no_due_date last. Defaults to excluding Resolved and Closed states. ' +
        'Group Assignment and verified personal assignee filters apply server-side. Use swsd_get_incident with ' +
        'detail_level long for full per-incident SLA detail.',
      inputSchema: validateListFilters(SlaRiskInput),
      outputSchema: z.object({
        incidents: z.array(SlaRiskIncidentOutput),
        counts: z.record(z.string(), z.number().int()).describe('Count of returned incidents per risk level.'),
        now: z.string().describe('ISO timestamp used as the reference clock for risk computation.'),
        pagination: PaginationWithScopeOutput,
        applied_filters: z.record(z.string(), z.unknown()),
        scan: z.object({
          candidates_scanned: z.number().int(),
          matches_in_page: z.number().int(),
          unscanned_candidates_remain: z.boolean(),
          client_filter_applied: z.boolean(),
          pages_scanned: z.number().int(),
          matches_scanned: z.number().int(),
          earlier_pages_excluded: z.boolean(),
          display_cap_applied: z.boolean(),
          incomplete: z.boolean().describe('True when SWSD returned inconsistent pagination or unreadable or repeated records.'),
          truncated: z.boolean().describe('True when earlier or later pages were skipped, returned candidates were incomplete, or max_results omitted scanned matches.'),
        }),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    async (rawInput) => {
      try {
        const input = rawInput;
        const now = new Date();

        const updatedPlan = planIncidentDates(input, now);
        const assigneeEmail = input.assignee_email?.trim().toLowerCase();
        const assignee = assigneeEmail ? await resolvePersonalGroup(ctx.client, assigneeEmail) : undefined;
        const params: Record<string, unknown> = {
          ...updatedPlan.params,
          ...assignmentParams(input.assigned_to_group, assignee),
          page: input.page,
          per_page: input.per_page,
          sort_by: 'due_at',
          sort_order: 'ASC',
        };
        if (input.states?.length) params.state = input.states;
        if (input.priorities?.length) params.priority = input.priorities;
        if (input.state_is_not?.length) params.state_is_not = input.state_is_not;
        const atRiskHours = input.at_risk_within_hours ?? 24;
        const includeNoDue = input.include_no_due_date ?? false;
        const kept: Array<NonNullable<ReturnType<typeof toIncidentSummary>> & SlaRiskResult> = [];
        const walk = new PageWalk(input.page);
        const fallback = emptyPagination(input.page, input.per_page);
        let pagination: PaginationMeta = fallback;
        let incomplete = false;
        let complete = false;
        let page = input.page;
        let pagesScanned = 0;
        let candidatesScanned = 0;
        let unreadableRisk = 0;
        let unreadableUpdate = false;
        while (assignee !== null) {
          const response = await ctx.client.get<unknown>('/incidents.json', { ...params, page });
          const raw = requireListArray(response.body);
          const observed = walk.observe(page, response, raw.map(row => {
            requireAssignmentScope(row, input.assigned_to_group, assignee);
            const incident = toIncidentSummary(row);
            return incident ? { id: incident.id, incident, row } : null;
          }));
          pagination = observed.pagination;
          incomplete = observed.incomplete;
          complete = observed.complete;
          pagesScanned++;
          candidatesScanned += raw.length;
          for (const { incident: inc, row } of observed.items) {
            const { match, row: current } = await verifyIncidentPredicates(ctx.client, inc.id, record(row)!, updatedPlan.cutoff, undefined,
              hydrated => {
                requireAssignmentScope(hydrated, input.assigned_to_group, assignee);
                requireIncidentLabels(hydrated, input);
              });
            unreadableUpdate ||= match === undefined;
            if (!match) continue;
            const risk = computeSlaRisk(current.due_at, current.sla_violations, atRiskHours, now);
            if (!risk) unreadableRisk++;
            else if (includeNoDue || risk.risk !== 'no_due_date') kept.push({ ...toIncidentSummary(current)!, ...risk });
          }
          if (observed.nextPage === undefined || input.max_results === undefined || kept.length >= input.max_results ||
            pagesScanned >= 10) break;
          page = observed.nextPage;
        }

        const sorted = sortByRisk(kept);

        const capped =
          input.max_results !== undefined
            ? sorted.slice(0, input.max_results)
            : sorted;

        const counts: Record<string, number> = {};
        for (const item of capped) {
          counts[item.risk] = (counts[item.risk] ?? 0) + 1;
        }

        const applied_filters: Record<string, unknown> = { ...updatedPlan.dates };
        if (input.states?.length) applied_filters.states = input.states;
        if (input.state_is_not?.length) applied_filters.state_is_not = input.state_is_not;
        if (input.priorities?.length) applied_filters.priorities = input.priorities;
        if (input.assigned_to_group !== undefined) applied_filters.assigned_to_group = input.assigned_to_group;
        if (assigneeEmail) applied_filters.assignee_email = assigneeEmail;

        const hasAnyFilter = Object.keys(applied_filters).length > 0;
        const unscannedCandidates = hasUnscannedCandidates(pagination);
        const clientFilterApplied = assignee !== null && (!includeNoDue || updatedPlan.cutoff !== undefined || unreadableRisk > 0);
        incomplete ||= unreadableUpdate || unreadableRisk > 0;
        const truncated = assignee !== null && (incomplete || input.page > 1 || unscannedCandidates || capped.length < kept.length);
        const scopedPagination = assignee === null ? fallback : withTotalScope(
          pagination, clientFilterApplied, hasAnyFilter, kept.length, complete && !incomplete,
        );

        const breachedCount = String(counts['breached'] ?? 0);
        const totalCount = String(capped.length);
        const summary =
          `SLA risk scan: ${totalCount} displayed incidents (${breachedCount} breached, ` +
          `${String(counts['critical'] ?? 0)} critical, ${String(counts['warning'] ?? 0)} warning, ` +
          `${String(counts['ok'] ?? 0)} ok, ${String(counts['no_due_date'] ?? 0)} no due date) ` +
          `from ${String(candidatesScanned)} candidates across ${String(pagesScanned)} page(s)` +
          `${truncated ? ' (truncated)' : ''}.` +
          (unreadableUpdate ? ' Some incident update times could not be verified.' : '') +
          (unreadableRisk ? ` SLA risk could not be verified for ${unreadableRisk} incidents. Use swsd_get_incident with detail_level=long for SLA details.` : '');

        return structuredResult(
          {
            incidents: capped.map((i) => ({
              id: i.id,
              number: i.number,
              name: i.name,
              state: i.state,
              priority: i.priority,
              assignee_email: i.assignee_email,
              updated_at: i.updated_at,
              url: i.url,
              due_at: i.due_at,
              minutes_to_breach: i.minutes_to_breach,
              risk: i.risk,
              sla_violations: i.sla_violations,
            })),
            counts,
            now: now.toISOString(),
            pagination: scopedPagination,
            applied_filters,
            scan: {
              candidates_scanned: candidatesScanned,
              matches_in_page: capped.length,
              unscanned_candidates_remain: unscannedCandidates,
              client_filter_applied: clientFilterApplied,
              pages_scanned: pagesScanned,
              matches_scanned: kept.length,
              earlier_pages_excluded: assignee !== null && input.page > 1,
              display_cap_applied: capped.length < kept.length,
              incomplete,
              truncated,
            },
          },
          summary,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );

  registerAppResource(
    server,
    'swsd-sla-risk-ui',
    UI_RESOURCE_URI,
    { description: 'SLA risk dashboard rendered by Apps-capable hosts.' },
    () => ({
      contents: [
        {
          uri: UI_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: loadUiResource('sla-risk'),
        },
      ],
    }),
  );
}
