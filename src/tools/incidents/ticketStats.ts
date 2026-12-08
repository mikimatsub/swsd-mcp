import { assignmentParams, requireAssignmentScope } from '../../utils/incidentScope.js';
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { TicketStatsInput, TicketStatsOutput } from '../../schemas/ticketStats.js';
import {
  compareIncidentTimestamps, formatIncidentTimestamp, parseIncidentTimestamp, type IncidentTimestamp,
} from '../../utils/incidentTimestamp.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toIncidentDetail, toIncidentSummary } from '../../swsd/mappers/incident.js';
import { PageWalk } from '../../swsd/pagination.js';
import { normalizedEmail, positiveId, record, wireId } from '../../swsd/recordShape.js';
import { computeSlaRisk } from '../../swsd/mappers/slaRisk.js';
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
    walk: new PageWalk(), coverage,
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

export function registerTicketStats(server: McpServer, ctx: ToolContext): void {
  registerAppTool(server, 'swsd_ticket_stats', {
    description: 'Summarize scanned tickets created OR last updated in [from, to), defaulting to the last seven days. ' +
      'Alternates created and updated incident-list queries, deduplicates IDs, and shares max_pages across both scans. ' +
      'Pass group for an exact team name or assigned_to_group for its queue ID. Exact totals are null when coverage is incomplete. ' +
      'The scanned block describes the observed tickets and their current states. ' +
      'Open excludes Resolved/Closed; unassigned means no individual assignee. Breached uses computeSlaRisk on open tickets at scan time, ' +
      'using due_at and any returned sla_violations (list rows may omit violations). ' +
      'Resolution counts and median elapsed hours use valid resolved_at timestamps in the window only; ' +
      'rows without resolved_at are excluded, never approximated with updated_at. The list API may omit resolved_at, so resolution metrics may be incomplete. ' +
      'An older ticket resolved during the window but last updated afterward can also be absent from these date-filtered scans. ' +
      'Median is null if no valid nonnegative created_at-to-resolved_at durations exist. Assignee/category breakdowns return the top ten.',
    inputSchema: TicketStatsInput,
    outputSchema: TicketStatsOutput,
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
      const now = new Date();
      const to = parseIncidentTimestamp(input.to ?? now.toISOString());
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
      const candidates = new Map<number, IncidentDetail>();
      const createdMatches = new Set<number>();
      while (scans.length > 0 && pagesScanned < input.max_pages) {
        const current = scans.shift()!;
        const { coverage } = current;
        const params = { ...current.params, ...assignmentParams(queueId), page: current.page, per_page: input.per_page };
        const response = await ctx.client.get<unknown>('/incidents.json', params);
        const rows = requireListArray(response.body);
        pagesScanned++;
        coverage.pages_scanned++;
        coverage.rows_scanned += rows.length;
        const details = rows.map(row => {
          requireAssignmentScope(row, queueId);
          return toIncidentDetail(row);
        });
        const observed = current.walk.observe(current.page, response, details, { probeToEnd: Boolean(response.collection) });
        coverage.upstream_candidates = observed.pagination.total ?? null;
        // Reconcile the newest valid projection independently of scan completeness.
        for (const detail of details) {
          if (!detail || !positiveId(detail.id)) continue;
          const previous = candidates.get(detail.id);
          const incomingTime = parseIncidentTimestamp(detail.updated_at);
          const previousTime = parseIncidentTimestamp(previous?.updated_at);
          const timestamp = current.kind === 'created' ? parseIncidentTimestamp(detail.created_at) : incomingTime;
          if (!timestamp) coverage.unreadable_timestamps++;
          if (current.kind === 'created' && inWindow(timestamp)) createdMatches.add(detail.id);
          if (!previous || (incomingTime && (!previousTime || compareIncidentTimestamps(incomingTime, previousTime) > 0))) {
            candidates.set(detail.id, detail);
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
      let inconsistentMembership = false;
      let undecidableMembership = false;
      let missingState = 0;
      let missingResolvedAt = 0;
      let missingSlaData = 0;
      let missingAssignee = 0;
      let unresolvedBreachStatus = false;
      const states = new Map<string, number>();
      const priorities = new Map<string, number>();
      const assignees = new Map<string, number>();
      const categories = new Map<string, number>();
      const resolutionHours: number[] = [];
      for (const detail of candidates.values()) {
        const created = parseIncidentTimestamp(detail.created_at);
        const updated = parseIncidentTimestamp(detail.updated_at);
        if (createdStream.coverage.complete && created && inWindow(created) !== createdMatches.has(detail.id)) {
          inconsistentMembership = true;
        }
        const createdInWindow = inWindow(created) || createdMatches.has(detail.id);
        if (!createdInWindow && !inWindow(updated)) {
          undecidableMembership ||= !created || !updated;
          continue;
        }
        const summary = toIncidentSummary(detail)!;
        counts.total++;
        const state = summary.state?.trim() || 'Unknown';
        if (!summary.state?.trim()) missingState++;
        const open = Boolean(summary.state?.trim()) && !['resolved', 'closed'].includes(state.toLowerCase());
        if (open) {
          counts.open++;
          const breached = computeSlaRisk(summary.due_at, detail.sla_violations ?? [], 24, now).risk === 'breached';
          if (breached) counts.breached++;
          if (!Array.isArray(detail.sla_violations)) {
            missingSlaData++;
            unresolvedBreachStatus ||= !breached;
          }
        }
        if (createdInWindow) counts.created_in_window++;
        const assigned = individualAssignment(detail.assignee);
        if (assigned === false) counts.unassigned++;
        if (assigned === undefined) missingAssignee++;
        // resolved_at is documented by SolarWinds' Power BI connector field
        // reference (2026-11-04); it is optional on REST list rows. Missing
        // timestamps stay missing; updated_at is never a resolution proxy.
        // https://documentation.solarwinds.com/en/success_center/swsd/content/completeguidetoswsd/powerbi.htm
        const resolved = parseIncidentTimestamp(detail.resolved_at);
        if (!resolved) missingResolvedAt++;
        if (inWindow(resolved)) {
          counts.resolved_in_window++;
          if (created && compareIncidentTimestamps(resolved, created) >= 0) {
            const fractionSeconds = Number('0.' + resolved.fraction) - Number('0.' + created.fraction);
            resolutionHours.push(((resolved.secondMs - created.secondMs) / 1_000 + fractionSeconds) / 3_600);
          }
        }
        increment(states, state);
        increment(priorities, summary.priority?.trim() || 'Unknown');
        const email = summary.assignee_email?.trim().toLowerCase();
        if (email && assigned) increment(assignees, email);
        increment(categories, summary.category?.trim() || 'Uncategorized');
      }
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
          created_in_window: createdStream.coverage.complete && !inconsistentMembership ? createdMatches.size : null,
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
        },
        scan: { pages_scanned: pagesScanned, truncated: !exact, inconsistent_membership: inconsistentMembership,
          created: createdStream.coverage, updated: updatedStream.coverage },
      };
      return structuredResult(result,
        `Ticket stats found ${counts.total} qualifying tickets across ${pagesScanned} pages${team ? ` for ${team.name}` : ''}.` +
        (exact ? '' : ' The exact ticket total is unknown.') +
        ` Among scanned tickets, ${counts.open} were open and ${counts.breached} showed an SLA breach.` +
        ` Resolution timestamps were missing or unreadable on ${missingResolvedAt} scanned tickets.`);
    } catch (err) {
      return mapSwsdError(err);
    }
  });
  registerAppResource(server, 'swsd-ticket-stats-ui', UI_RESOURCE_URI,
    { description: 'Ticket stats summary rendered by Apps-capable hosts.' },
    () => ({ contents: [{ uri: UI_RESOURCE_URI, mimeType: RESOURCE_MIME_TYPE, text: loadUiResource('ticket-stats') }] }));
}
