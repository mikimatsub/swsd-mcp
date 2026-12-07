import { normalizedEmail, wireId, record } from '../swsd/recordShape.js';
import { InputError } from './idResolver.js';
import { matchesPersonalGroup, type PersonalGroup } from './personalGroupResolver.js';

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
