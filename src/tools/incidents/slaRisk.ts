import type { McpServer } from '@modelcontextprotocol/server';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { SlaRiskInput } from '../../schemas/slaRisk.js';
import { PaginationWithScopeOutput } from '../../schemas/output.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { requireListArray } from '../../swsd/list-helper.js';
import { emptyPagination, observePageBounds, withTotalScope, type PaginationMeta } from '../../swsd/pagination.js';
import { positiveId } from '../../swsd/recordShape.js';
import { toIncidentDetail, toIncidentSummary } from '../../swsd/mappers/incident.js';
import { computeSlaRisk, sortByRisk } from '../../swsd/mappers/slaRisk.js';
import { loadUiResource } from '../../mcp/uiResources.js';
import { passesUpdatedCutoff, planIncidentDates } from '../../utils/incidentDates.js';
import { assignmentParams, requireAssignmentScope } from '../../utils/incidentScope.js';
import { resolvePersonalGroup } from '../../utils/personalGroupResolver.js';
import { InputError } from '../../utils/idResolver.js';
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
      inputSchema: SlaRiskInput,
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
        const clientFilterApplied = assignee !== null && (!includeNoDue || updatedPlan.cutoff !== undefined);
        const kept: Array<NonNullable<ReturnType<typeof toIncidentSummary>> & ReturnType<typeof computeSlaRisk>> = [];
        const seen = new Set<number>();
        const fallback = emptyPagination(input.page, input.per_page);
        let pagination: PaginationMeta = fallback;
        let incomplete = false;
        let bounds: { total?: number; lastPage?: number } = {};
        let page = input.page;
        let pagesScanned = 0;
        let candidatesScanned = 0;
        while (assignee !== null) {
          const response = await ctx.client.get<unknown>('/incidents.json', { ...params, page });
          const raw = requireListArray(response.body);
          const observed = observePageBounds(bounds, response, input.page === 1 ? candidatesScanned + raw.length : undefined);
          bounds = observed;
          pagination = {
            ...response.pagination, total: observed.total, has_more: observed.more,
            next_page: observed.more ? response.pagination.next_page ?? page + 1 : undefined,
          };
          incomplete ||= observed.conflict || pagination.page !== page ||
            (!raw.length && (pagination.has_more || (page > input.page && observed.lastPage === page)));
          pagesScanned++;
          candidatesScanned += raw.length;
          for (const row of raw) {
            requireAssignmentScope(row, input.assigned_to_group, assignee);
            const inc = toIncidentSummary(row);
            if (!inc || !positiveId(inc.id) || seen.has(inc.id)) { incomplete = true; continue; }
            seen.add(inc.id);
            if (!passesUpdatedCutoff(inc.updated_at, updatedPlan.cutoff)) continue;
            const detail = toIncidentDetail(row);
            const risk = computeSlaRisk(inc.due_at, detail?.sla_violations ?? [], atRiskHours, now);
            if (includeNoDue || risk.risk !== 'no_due_date') kept.push({ ...inc, ...risk });
          }
          if (observed.conflict || (!raw.length && pagination.has_more) ||
            !pagination.has_more || input.max_results === undefined || kept.length >= input.max_results ||
            pagesScanned >= 10 || page >= 10_000) break;
          if ((pagination.next_page ?? page + 1) !== page + 1) {
            throw new InputError('SWSD returned discontinuous pagination during the SLA scan.');
          }
          page++;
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
        incomplete ||= assignee !== null && pagination.total !== undefined &&
          (seen.size > pagination.total || (input.page === 1 &&
            (pagination.has_more ? seen.size >= pagination.total : seen.size !== pagination.total)));
        const truncated = assignee !== null && (incomplete || input.page > 1 || pagination.has_more || capped.length < kept.length);
        const scopedPagination = assignee === null ? fallback : withTotalScope(
          pagination, clientFilterApplied, hasAnyFilter, kept.length, !incomplete && input.page === 1 && !pagination.has_more,
        );
        if (incomplete) scopedPagination.matched_total = null;

        const breachedCount = String(counts['breached'] ?? 0);
        const totalCount = String(capped.length);
        const summary =
          `SLA risk scan: ${totalCount} incidents (${breachedCount} breached, ` +
          `${String(counts['critical'] ?? 0)} critical, ${String(counts['warning'] ?? 0)} warning, ` +
          `${String(counts['ok'] ?? 0)} ok, ${String(counts['no_due_date'] ?? 0)} no due date) ` +
          `from ${String(candidatesScanned)} candidates across ${String(pagesScanned)} page(s)` +
          `${truncated ? ' (truncated)' : ''}.`;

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
              unscanned_candidates_remain: pagination.has_more || incomplete,
              client_filter_applied: clientFilterApplied,
              pages_scanned: pagesScanned,
              matches_scanned: kept.length,
              earlier_pages_excluded: assignee !== null && input.page > 1,
              display_cap_applied: capped.length < kept.length,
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
