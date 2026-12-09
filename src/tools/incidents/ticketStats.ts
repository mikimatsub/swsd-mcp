import { assignmentParams, requireAssignmentScope } from '../../utils/incidentScope.js';
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { LegacyTicketStatsOutput, TicketStatsInput, TicketStatsOutput, type TicketStatsMetricEvidence } from '../../schemas/ticketStats.js';
import { validateListFilters } from '../../schemas/listFilters.js';
import {
  compareIncidentTimestamps, formatIncidentTimestamp, parseIncidentTimestamp, type IncidentTimestamp,
} from '../../utils/incidentTimestamp.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toIncidentDetail, toIncidentSummary } from '../../swsd/mappers/incident.js';
import { readSlaEvidence } from '../../swsd/mappers/slaRisk.js';
import { PageWalk, PaginationIntegrityError } from '../../swsd/pagination.js';
import { normalizedEmail, record, wireId } from '../../swsd/recordShape.js';
import { loadUiResource } from '../../mcp/uiResources.js';
import type { ToolContext } from '../../config/toolRegistry.js';
import { resolveTeamByName } from '../lookups/listDirectory.js';
import { requireListArray } from '../../swsd/list-helper.js';

const UI_RESOURCE_URI = 'ui://swsd/ticket-stats.html';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
type IncidentDetail = NonNullable<ReturnType<typeof toIncidentDetail>>;
type Stream = TicketStatsOutput['scan']['created'];

function dateStream(kind: 'created' | 'updated', window: TicketStatsOutput['window']) {
  const coverage: Stream = { pages_scanned: 0, rows_scanned: 0, upstream_candidates: null,
    unreadable_timestamps: 0, complete: false, stop_reason: 'not_started' };
  return {
    kind, page: 1, params: { [`${kind}_from`]: window.from, [`${kind}_to`]: window.to },
    walk: new PageWalk(), coverage, matches: new Set<number>(),
  };
}

function increment(counts: Map<string, number>, label: string): void {
  counts.set(label, (counts.get(label) ?? 0) + 1);
}

function ranked(counts: Map<string, number>): Array<[string, number]> {
  return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'en'));
}

function individualAssignment(value: unknown): boolean | undefined {
  if (value === null) return false;
  const assignee = record(value);
  if (!assignee) return undefined;
  if (assignee.is_user === false || assignee.is_user === 'false') return false;
  if (wireId(assignee.id) || normalizedEmail(assignee.email) ||
    (typeof assignee.name === 'string' && assignee.name.trim())) return true;
  return undefined;
}

function categoryLabel(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === 'string') return value.trim() || null;
  const category = record(value);
  if (typeof category?.name !== 'string') return undefined;
  return category.name.trim() || (wireId(category.id) === undefined ? null : undefined);
}

function earlierThan(left: IncidentTimestamp | undefined, right: IncidentTimestamp | undefined): boolean {
  return right !== undefined && (left === undefined || compareIncidentTimestamps(left, right) < 0);
}

function consensus<T>(values: readonly (T | undefined)[]) {
  const readable = new Set(values.filter(value => value !== undefined));
  return { value: readable.size === 1 ? readable.values().next().value : undefined, conflict: readable.size > 1 };
}

const negotiatedOutput = z.union([LegacyTicketStatsOutput, TicketStatsOutput]);

export function registerTicketStats(server: McpServer, ctx: ToolContext): void {
  registerAppTool(server, 'swsd_ticket_stats', {
    description: 'Summarize scanned tickets created OR last updated in [from, to), defaulting to the last seven days. ' +
      'Alternates created and updated incident-list queries, deduplicates IDs, and shares max_pages across both scans. ' +
      'Pass group for an exact team name or assigned_to_group for its queue ID. ' +
      'Use result_format=coverage for per-stream coverage and null exact totals when evidence is incomplete. ' +
      'The default returns the 3.6.0 shape after a verified ticket scan. Resolution and SLA counts use recorded evidence. ' +
      'The scanned block describes the observed tickets and their current states. ' +
      'Open excludes Resolved/Closed; unassigned means no individual assignee. Breached counts open tickets past a readable deadline ' +
      'or with a recorded SLA violation. List rows may omit SLA fields. ' +
      'Resolution counts and median elapsed hours use valid resolved_at timestamps in the window only; ' +
      'rows without resolved_at are excluded, never approximated with updated_at. The list API may omit resolved_at, so resolution metrics may be incomplete. ' +
      'An older ticket resolved during the window but last updated afterward can also be absent from these date-filtered scans. ' +
      'Median is null if no valid nonnegative created_at-to-resolved_at durations exist. Assignee/category breakdowns return the top ten.',
    inputSchema: validateListFilters(TicketStatsInput),
    outputSchema: negotiatedOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
  }, async (rawInput) => {
    try {
      const parsed = TicketStatsInput.safeParse(rawInput);
      if (!parsed.success) return toolError('Invalid ticket stats input: ' + parsed.error.message);
      const input = parsed.data;
      if (input.group !== undefined && input.assigned_to_group !== undefined) {
        return toolError('Supply either group or assigned_to_group.');
      }
      const now = new Date().toISOString();
      const scanTime = parseIncidentTimestamp(now)!;
      const to = input.to ? parseIncidentTimestamp(input.to) : scanTime;
      const from = input.from ? parseIncidentTimestamp(input.from)
        : to && { ...to, secondMs: to.secondMs - WEEK_MS };
      if (!from || !to || compareIncidentTimestamps(from, to) >= 0) {
        return toolError('Ticket stats window must have a valid from strictly before to.');
      }
      const window = { from: formatIncidentTimestamp(from), to: formatIncidentTimestamp(to) };
      const team = input.group === undefined ? undefined : await resolveTeamByName(ctx.client, input.group);
      const queueId = team?.id ?? input.assigned_to_group;
      const scope = queueId === undefined ? null : {
        assigned_to_group: queueId, ...(team ? { group: team.name } : {}),
      };
      const inWindow = (time: IncidentTimestamp | undefined): time is IncidentTimestamp =>
        time !== undefined && compareIncidentTimestamps(time, from) >= 0 && compareIncidentTimestamps(time, to) < 0;
      // Separate queries preserve OR semantics: combining the date filters would
      // incorrectly exclude older incidents updated/resolved during this window.
      // Query keys follow listIncidents.ts and https://apidoc.samanage.com/.
      const createdStream = dateStream('created', window);
      const updatedStream = dateStream('updated', window);
      const scans = [createdStream, updatedStream];
      let pagesScanned = 0;
      const candidates = new Map<number, { updated: IncidentTimestamp | undefined; created: Set<string>; projections: Array<{
        detail: IncidentDetail; sla: Pick<ReturnType<typeof readSlaEvidence>, 'overdue' | 'violation'>;
      }> }>();
      while (scans.length > 0 && pagesScanned < input.max_pages) {
        const current = scans.shift()!;
        const { coverage } = current;
        pagesScanned++;
        coverage.pages_scanned++;
        const params = { ...current.params, ...assignmentParams(queueId), page: current.page, per_page: input.per_page };
        const response = await ctx.client.get<unknown>('/incidents.json', params).catch((error: unknown) => {
          if (error instanceof PaginationIntegrityError) return null;
          throw error;
        });
        if (!response) {
          coverage.stop_reason = 'inconsistent';
          coverage.upstream_candidates = null;
          continue;
        }
        const rows = requireListArray(response.body);
        coverage.rows_scanned += rows.length;
        const details = rows.map(row => {
          requireAssignmentScope(row, queueId);
          const raw = record(row);
          const id = wireId(raw?.id);
          const detail = toIncidentDetail(raw);
          if (!raw || !id || !detail) return null;
          const { overdue, violation } = readSlaEvidence(raw.due_at, raw.sla_violations, scanTime);
          return { id, detail, sla: { overdue, violation } };
        });
        const observed = current.walk.observe(current.page, response, details);
        coverage.upstream_candidates = observed.pagination.total ?? null;
        // Reconcile the newest valid projection independently of scan completeness.
        for (const projection of details) {
          if (!projection) continue;
          const { detail } = projection;
          const previous = candidates.get(detail.id);
          const incomingTime = parseIncidentTimestamp(detail.updated_at);
          const createdAt = parseIncidentTimestamp(detail.created_at);
          const created = previous?.created ?? new Set<string>();
          if (createdAt) created.add(formatIncidentTimestamp(createdAt));
          const timestamp = current.kind === 'created' ? createdAt : incomingTime;
          if (!timestamp) coverage.unreadable_timestamps++;
          if (inWindow(timestamp)) current.matches.add(detail.id);
          if (!previous || earlierThan(previous.updated, incomingTime)) {
            candidates.set(detail.id, { updated: incomingTime, created, projections: [projection] });
          } else if (!earlierThan(incomingTime, previous.updated)) {
            previous.projections.push(projection);
          }
        }
        if (observed.incomplete) coverage.stop_reason = 'inconsistent';
        else if (observed.nextPage !== undefined) {
          coverage.stop_reason = 'budget';
          current.page = observed.nextPage;
          scans.push(current);
        } else if (observed.pagination.page_limit_reached) coverage.stop_reason = 'page_limit';
        else if (coverage.unreadable_timestamps > 0) coverage.stop_reason = 'unreadable_timestamp';
        else {
          coverage.complete = observed.complete;
          coverage.stop_reason = observed.complete ? 'exhausted' : 'inconsistent';
        }
      }
      const counts = { total: 0, open: 0, resolved_in_window: 0, created_in_window: 0, breached: 0, unassigned: 0 };
      const inconsistentStreams = new Set<typeof createdStream>();
      let undecidableMembership = false;
      let missingState = 0;
      let missingResolvedAt = 0;
      let missingDuration = false;
      let missingSlaData = 0;
      let missingAssignee = 0;
      let unresolvedAssigneeIdentity = 0;
      let unresolvedBreachStatus = false;
      let conflictingMetrics = false;
      let conflictingProjections = 0;
      let conflictingCategories = 0;
      let unresolvedCategories = 0;
      const states = new Map<string, number>();
      const priorities = new Map<string, number>();
      const assignees = new Map<string, number>();
      const categories = new Map<string, number>();
      const resolutionHours: number[] = [];
      for (const [id, { updated, created, projections }] of candidates) {
        const creation = consensus([...created]);
        const createdMembership = [...created].map(value => inWindow(parseIncidentTimestamp(value)));
        const observations = projections.map(({ detail, sla }) => {
          const summary = toIncidentSummary(detail)!;
          const resolved = parseIncidentTimestamp(detail.resolved_at);
          const assigned = individualAssignment(detail.assignee);
          const state = summary.state?.trim() || undefined;
          const open = state === undefined ? undefined : !['resolved', 'closed'].includes(state.toLowerCase());
          return {
            resolvedAt: resolved && formatIncidentTimestamp(resolved), open, state, assigned, ...sla,
            priority: summary.priority?.trim() || undefined,
            email: assigned ? normalizedEmail(summary.assignee_email) : undefined,
            assigneeId: assigned ? wireId(record(detail.assignee)?.id) : undefined,
            category: categoryLabel(detail.category),
            categoryId: wireId(record(detail.category)?.id),
          };
        });
        for (const stream of [createdStream, updatedStream]) {
          const membership = stream.kind === 'created' ? createdMembership
            : [updated && inWindow(updated)];
          if (stream.coverage.complete && membership.some(value => value !== undefined && value !== stream.matches.has(id))) {
            inconsistentStreams.add(stream);
          }
        }
        const createdInWindow = createdStream.matches.has(id) || createdMembership.includes(true);
        if (!createdInWindow && !updatedStream.matches.has(id) && !inWindow(updated)) {
          undecidableMembership ||= !updated || created.size === 0;
          continue;
        }
        let projectionConflict = creation.conflict;
        const agreed = <K extends keyof typeof observations[number]>(key: K, required = false) => {
          const evidence = consensus(observations.map(row => row[key]));
          projectionConflict ||= evidence.conflict;
          conflictingMetrics ||= required && evidence.conflict;
          return evidence;
        };
        counts.total++;
        const state = agreed('state', true).value;
        const open = agreed('open').value;
        if (open === undefined) missingState++;
        if (open) counts.open++;
        let breached: boolean | undefined = open === false ? false : undefined;
        if (open === true) {
          const overdue = agreed('overdue');
          const violation = agreed('violation');
          if (overdue.value === undefined || violation.value === undefined) missingSlaData++;
          if (overdue.value === true || violation.value === true) breached = true;
          else if (overdue.conflict || violation.conflict) conflictingMetrics = true;
          else if (overdue.value === false && violation.value === false) breached = false;
        }
        if (breached) counts.breached++;
        unresolvedBreachStatus ||= breached === undefined;
        if (createdInWindow) counts.created_in_window++;
        const assigned = agreed('assigned', true).value;
        if (assigned === false) counts.unassigned++;
        if (assigned === undefined) missingAssignee++;
        // resolved_at is documented by SolarWinds' Power BI connector field
        // reference (2026-11-04); it is optional on REST list rows. Missing
        // timestamps stay missing; updated_at is never a resolution proxy.
        // https://documentation.solarwinds.com/en/success_center/swsd/content/completeguidetoswsd/powerbi.htm
        const resolved = parseIncidentTimestamp(agreed('resolvedAt', true).value);
        if (resolved === undefined) missingResolvedAt++;
        if (inWindow(resolved)) {
          counts.resolved_in_window++;
          conflictingMetrics ||= creation.conflict;
          const createdAt = parseIncidentTimestamp(creation.value);
          if (createdAt && compareIncidentTimestamps(resolved, createdAt) >= 0) {
            resolutionHours.push(((resolved.secondMs - createdAt.secondMs) / 1_000 +
              Number('0.' + resolved.fraction) - Number('0.' + createdAt.fraction)) / 3_600);
          } else missingDuration = true;
        }
        increment(states, state ?? 'Unknown');
        increment(priorities, agreed('priority').value ?? 'Unknown');
        const email = agreed('email').value;
        const assigneeId = agreed('assigneeId');
        if (assigned) {
          if (email && !assigneeId.conflict) increment(assignees, email);
          else unresolvedAssigneeIdentity++;
        }
        const category = agreed('category');
        const categoryId = agreed('categoryId');
        if (category.conflict || categoryId.conflict || (category.value === null && categoryId.value !== undefined)) {
          conflictingCategories++;
          increment(categories, 'Unknown');
        } else if (category.value === undefined) {
          unresolvedCategories++;
          increment(categories, 'Unknown');
        } else increment(categories, category.value ?? 'Uncategorized');
        if (projectionConflict) conflictingProjections++;
      }
      for (const { coverage } of inconsistentStreams) {
        coverage.complete = false;
        coverage.stop_reason = 'inconsistent';
      }
      const inconsistentMembership = inconsistentStreams.size > 0;
      resolutionHours.sort((a, b) => a - b);
      const middle = Math.floor(resolutionHours.length / 2);
      const median = resolutionHours.length === 0 ? null : resolutionHours.length % 2
        ? resolutionHours[middle]!
        : (resolutionHours[middle - 1]! + resolutionHours[middle]!) / 2;
      const exact = createdStream.coverage.complete && updatedStream.coverage.complete &&
        !inconsistentMembership && !undecidableMembership;
      const result: TicketStatsOutput = {
        window, scope,
        totals: {
          total: exact ? counts.total : null,
          open: exact && !missingState ? counts.open : null,
          created_in_window: createdStream.coverage.complete ? createdStream.matches.size : null,
          resolved_in_window: exact && !missingResolvedAt ? counts.resolved_in_window : null,
          breached: exact && !missingState && !unresolvedBreachStatus ? counts.breached : null,
          unassigned: exact && !missingAssignee ? counts.unassigned : null,
        },
        scanned: {
          counts,
          by_state: ranked(states).map(([state, count]) => ({ state, count })),
          by_priority: ranked(priorities).map(([priority, count]) => ({ priority, count })),
          by_assignee: ranked(assignees).slice(0, 10).map(([email, count]) => ({ email, count })),
          by_category: ranked(categories).slice(0, 10).map(([category, count]) => ({ category, count })),
          median_resolution_hours: median,
          resolution_duration_samples: resolutionHours.length,
          missing_resolved_at: missingResolvedAt,
          missing_sla_data: missingSlaData,
          missing_state: missingState,
          missing_assignee: missingAssignee,
          conflicting_projections: conflictingProjections,
        },
        scan: { pages_scanned: pagesScanned, truncated: !exact, inconsistent_membership: inconsistentMembership,
          created: createdStream.coverage, updated: updatedStream.coverage },
      };
      const incompleteBreakdown = missingAssignee + unresolvedAssigneeIdentity;
      const evidence: TicketStatsMetricEvidence = {
        ...(missingState ? { open: 'lower_bound' } : {}),
        ...(missingAssignee ? { unassigned: 'lower_bound' } : {}),
        ...(unresolvedBreachStatus ? { breached: 'lower_bound' } : {}),
        ...(missingResolvedAt ? { resolved_in_window: 'recorded' } : {}),
        ...(incompleteBreakdown ? { by_assignee: 'lower_bound' } : {}),
        ...(conflictingCategories || unresolvedCategories ? { by_category: 'unresolved_labels' } : {}),
      };
      const breakdownNote = incompleteBreakdown
        ? ` The assignee breakdown is incomplete for ${incompleteBreakdown} tickets with unresolved assignee data. Displayed assignee counts are lower bounds.`
        : '';
      const categoryNote = conflictingCategories
        ? ` Tickets with conflicting category projections (${conflictingCategories}) were counted under Unknown.` : '';
      const missingCategoryNote = unresolvedCategories
        ? ` Tickets with unreadable or missing category labels (${unresolvedCategories}) were counted under Unknown.` : '';
      const summary = `Ticket stats found ${counts.total} qualifying tickets across ${pagesScanned} pages${team ? ` for ${team.name}` : ''}.` +
        (exact ? '' : ' The exact ticket total is unknown.') +
        ` Among scanned tickets, ${counts.open} were open and ${counts.breached} showed an SLA breach.` +
        ` Resolution timestamps were missing or unreadable on ${missingResolvedAt} scanned tickets.` +
        breakdownNote + categoryNote + missingCategoryNote;
      const metricMeta = Object.keys(evidence).length ? { 'swsd/ticketStatsMetricEvidence': evidence } : undefined;
      if (input.result_format === 'coverage') return structuredResult(result, summary, metricMeta);
      if (!exact || conflictingMetrics) return toolError(
        'Ticket stats are incomplete for the original result format.',
        'Use result_format=coverage for verified totals and observations, or narrow the time window and retry.',
      );
      // The released counts refer to qualifying evidence on tickets in the date scans.
      // Optional fields can limit those metrics even when the ticket population is exact.
      const legacy = LegacyTicketStatsOutput.parse({
        window, totals: counts, scan: { pages_scanned: pagesScanned, truncated: false },
        by_state: result.scanned.by_state, by_priority: result.scanned.by_priority,
        by_assignee: result.scanned.by_assignee, by_category: result.scanned.by_category,
        median_resolution_hours: missingDuration ? null : median,
      });
      return structuredResult(legacy, summary +
        (missingState ? ' The open count is a lower bound because some states were unreadable or absent.' : '') +
        (missingAssignee ? ' The unassigned count is a lower bound because some assignee data was unreadable or absent.' : '') +
        (unresolvedBreachStatus ? ' The breach count is a lower bound because some SLA data was unreadable or absent.' : '') +
        (missingResolvedAt ? ' The resolution count and median use recorded resolution timestamps only.' : '') +
        (missingDuration ? ' The median is unavailable because a recorded resolution has no verified duration.' : ''),
      metricMeta);
    } catch (err) {
      return mapSwsdError(err);
    }
  });
  registerAppResource(server, 'swsd-ticket-stats-ui', UI_RESOURCE_URI,
    { description: 'Ticket stats summary rendered by Apps-capable hosts.' },
    () => ({ contents: [{ uri: UI_RESOURCE_URI, mimeType: RESOURCE_MIME_TYPE, text: loadUiResource('ticket-stats') }] }));
}
