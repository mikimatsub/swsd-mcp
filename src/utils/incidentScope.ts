import { normalizedEmail, wireId, record } from '../swsd/recordShape.js';
import { InputError } from './idResolver.js';
import { matchesPersonalGroup, type PersonalGroup } from './personalGroupResolver.js';

/** Detail may supersede a server-filtered projection after the list was read. */
export function requireIncidentLabels(row: Record<string, unknown>, filters: {
  states?: string[]; priorities?: string[]; state_is_not?: string[];
  categories?: string[]; sites?: string[]; departments?: string[];
}) {
  for (const [field, allowed, excluded] of [
    ['state', filters.states, filters.state_is_not], ['priority', filters.priorities, undefined],
    ['category', filters.categories, undefined], ['site', filters.sites, undefined],
    ['department', filters.departments, undefined],
  ] as const) {
    if (!allowed?.length && !excluded?.length) continue;
    const value = row[field];
    const label = typeof value === 'string' ? value : record(value)?.name;
    if (label === undefined && value === undefined) continue; // Honor the upstream filter on omitted fields.
    const folded = typeof label === 'string' ? label.trim().toLowerCase() : undefined;
    const has = (labels: string[]) => labels.some(label => label.trim().toLowerCase() === folded);
    if ((allowed?.length && !has(allowed)) || (excluded?.length && (folded === undefined || has(excluded)))) {
      throw new InputError('Incident detail conflicts with the filtered list scope.');
    }
  }
}

export function assignmentParams(queue: number | undefined, assignee?: PersonalGroup | null) {
  return {
    ...(queue === undefined ? {} : { assigned_to_group: [queue] }),
    ...(assignee ? { assigned_to: [assignee.id] } : {}),
  };
}

export function requireAssignmentScope(value: unknown, queue: number | undefined, assignee?: PersonalGroup | null) {
  const row = record(value);
  if ((queue !== undefined || assignee) && !wireId(row?.id)) {
    throw new InputError('SWSD returned an unreadable record in the assignment scope.');
  }
  if (queue !== undefined && wireId(record(row?.group_assignee)?.id) !== queue) {
    throw new InputError('SWSD did not honor the Group Assignment filter.');
  }
  if (assignee && !matchesPersonalGroup(row?.assignee, assignee)) {
    throw new InputError('SWSD did not honor the personal assignee filter.');
  }
}

export function requireRequesterScope(
  value: unknown, field: 'requester' | 'created_by', email: string, ids: number[],
) {
  const row = record(value);
  const party = record(row?.[field]);
  if (!wireId(row?.id) || normalizedEmail(party?.email) !== email ||
    (field === 'created_by' && party?.id !== undefined && !ids.includes(wireId(party.id) ?? 0))) {
    throw new InputError(`SWSD did not honor the ${field === 'created_by' ? 'creator' : 'requester'} filter.`);
  }
}
