import type { ListIncidentsInput } from '../schemas/incident.js';
import type { SwsdClient } from '../swsd/client.js';
import { requireListArray } from '../swsd/list-helper.js';
import { emptyPagination, hasUnscannedCandidates, PageWalk, withTotalScope } from '../swsd/pagination.js';
import { IncidentSummaryOutput } from '../schemas/incidentOutput.js';
import { normalizedEmail, record } from '../swsd/recordShape.js';
import { toIncidentSummary } from '../swsd/mappers/incident.js';
import { planIncidentDates } from './incidentDates.js';
import { verifyIncidentPredicates } from './incidentPredicates.js';
import { assignmentParams, requireAssignmentScope, requireRequesterScope } from './incidentScope.js';
import { planIncidentText } from './incidentText.js';
import { resolvePersonalGroup } from './personalGroupResolver.js';
import { resolveRequesterIds } from './requesterResolver.js';

function fold(value: string) {
  return value.trim().toLowerCase();
}

export async function queryIncidents(client: SwsdClient, input: ListIncidentsInput, currentUser?: Record<string, unknown>) {
  const { params: dateParams, dates, cutoff } = planIncidentDates(input);
  const constraints: Record<string, unknown> = { ...dateParams };
  const applied_filters: Record<string, unknown> = { ...dates };
  for (const [key, upstream] of [
    ['states', 'state'], ['priorities', 'priority'], ['categories', 'category'],
    ['sites', 'site'], ['departments', 'department'], ['state_is_not', 'state_is_not'],
  ] as const) {
    const value = input[key];
    if (value?.length) {
      constraints[upstream] = value;
      applied_filters[key] = value;
    }
  }
  const assigneeEmail = normalizedEmail(input.assignee_email);
  const requesterEmail = normalizedEmail(input.requester_email);
  const creatorEmail = normalizedEmail(input.created_by_email);
  if (assigneeEmail) applied_filters.assignee_email = assigneeEmail;
  if (requesterEmail) applied_filters.requester_email = requesterEmail;
  if (creatorEmail) applied_filters.created_by_email = creatorEmail;
  if (input.assigned_to_group !== undefined) applied_filters.assigned_to_group = input.assigned_to_group;
  const hasServerScope = Object.keys(constraints).length > 0 || input.assigned_to_group !== undefined ||
    Boolean(assigneeEmail || requesterEmail || creatorEmail);

  const subcategories = new Set(input.subcategories?.map(fold));
  const origins = new Set(input.origins?.map(fold));
  if (subcategories.size) applied_filters.subcategories = input.subcategories;
  if (origins.size) applied_filters.origins = input.origins;
  if (input.unassigned) applied_filters.unassigned = true;
  if (input.custom_field) applied_filters.custom_field = input.custom_field;
  const text = planIncidentText(input.query, input.query_match, hasServerScope);
  Object.assign(applied_filters, text.echo);

  const assignee = assigneeEmail ? await resolvePersonalGroup(client, assigneeEmail, currentUser) : undefined;
  const requesterIds = requesterEmail ? await resolveRequesterIds(client, requesterEmail) : undefined;
  const creatorIds = creatorEmail
    ? creatorEmail === requesterEmail ? requesterIds : await resolveRequesterIds(client, creatorEmail) : undefined;
  if (requesterIds) applied_filters.requester_ids = requesterIds;
  if (creatorIds) applied_filters.created_by_ids = creatorIds;
  if (assignee === null || requesterIds?.length === 0 || creatorIds?.length === 0) {
    return {
      incidents: [], applied_filters, pagination: emptyPagination(input.page, input.per_page),
      scan: { candidates_scanned: 0, matches_in_page: 0, unscanned_candidates_remain: false, client_filter_applied: false },
    };
  }

  Object.assign(constraints, assignmentParams(input.assigned_to_group, assignee));
  if (requesterIds) constraints.requested_by = requesterIds;
  if (creatorIds) constraints.created_by = creatorIds;
  if (text.query) constraints.query = text.query;
  const params: Record<string, unknown> = { ...constraints, page: input.page, per_page: input.per_page };
  if (input.sort_by) params.sort_by = input.sort_by;
  if (input.sort_order) params.sort_order = input.sort_order;
  const response = await client.get<unknown>('/incidents.json', params);
  const rows = requireListArray(response.body);
  const observed = new PageWalk(input.page).observe(input.page, response, rows.map(row => {
    requireAssignmentScope(row, input.assigned_to_group, assignee);
    if (requesterEmail && requesterIds) requireRequesterScope(row, 'requester', requesterEmail, requesterIds);
    if (creatorEmail && creatorIds) requireRequesterScope(row, 'created_by', creatorEmail, creatorIds);
    const summary = toIncidentSummary(row);
    const raw = record(row);
    return summary && raw ? { id: summary.id, summary, raw } : null;
  }));
  const incidents = [];
  let incomplete = observed.incomplete;
  for (const { summary, raw } of observed.items) {
    if ((input.unassigned && raw.assignee !== null) ||
      (subcategories.size && (!summary.subcategory || !subcategories.has(fold(summary.subcategory)))) ||
      (origins.size && (!summary.origin || !origins.has(fold(summary.origin)))) ||
      (input.custom_field && !customFieldMatches(raw.custom_fields_values, input.custom_field))) continue;
    const { match, updatedAt } = await verifyIncidentPredicates(client, summary.id, raw, cutoff, text.match);
    if (match === undefined) incomplete = true;
    else if (match) incidents.push(IncidentSummaryOutput.parse({ ...summary, updated_at: updatedAt }));
  }
  const local = Boolean(text.match || input.unassigned || input.custom_field || subcategories.size || origins.size || cutoff);
  return {
    incomplete,
    incidents,
    pagination: withTotalScope(observed.pagination, local, Object.keys(constraints).length > 0, incidents.length,
      observed.complete && !incomplete),
    applied_filters,
    scan: {
      candidates_scanned: rows.length, matches_in_page: incidents.length,
      unscanned_candidates_remain: hasUnscannedCandidates(observed.pagination), client_filter_applied: local,
    },
  };
}

function customFieldMatches(value: unknown, filter: NonNullable<ListIncidentsInput['custom_field']>): boolean {
  return Array.isArray(value) && value.some(entry => {
    const field = record(entry);
    return typeof field?.name === 'string' && fold(field.name) === fold(filter.name) && field.value === filter.value;
  });
}
