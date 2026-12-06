import type { SwsdClient } from '../swsd/client.js';
import { requireListArray } from '../swsd/list-helper.js';
import { parseLinkHeader } from '../swsd/pagination.js';
import { normalizedEmail, positiveId, record, unwrapRecord, wireId } from '../swsd/recordShape.js';
import { InputError } from './idResolver.js';

export interface PersonalGroup {
  email: string;
  id: number;
}

export async function resolvePersonalGroup(
  client: SwsdClient, email: string, currentUser?: Record<string, unknown>,
): Promise<PersonalGroup | null> {
  const wanted = email.trim().toLowerCase();
  const user = currentUser && Object.hasOwn(currentUser, 'group_ids')
    ? currentUser : await findUser(client, wanted);
  if (!user) return null;
  if (!Array.isArray(user.group_ids) || user.group_ids.some(id => positiveId(id) === undefined)) {
    throw new InputError('The SWSD user has invalid group memberships. Check the user directory.');
  }
  const ids = [...new Set(user.group_ids as number[])];
  if (ids.length > 100) throw new InputError('Personal group lookup exceeded the 100-membership limit.');
  let personal: PersonalGroup | undefined;
  // Stop scheduling detail reads on the first failed batch.
  for (let start = 0; start < ids.length; start += 4) {
    const groups = await Promise.all(ids.slice(start, start + 4).map(async id => {
      const { body } = await client.get<unknown>(`/groups/${id}.json`);
      const group = unwrapRecord(body, 'group');
      if (!group || wireId(group.id) !== id || typeof group.is_user !== 'boolean') {
        throw new InputError('SWSD returned an invalid group during personal group lookup.');
      }
      return group.is_user && normalizedEmail(group.email) === wanted ? { id, email: wanted } : undefined;
    }));
    for (const group of groups) {
      if (!group) continue;
      if (personal) throw new InputError('The SWSD user has ambiguous personal groups.');
      personal = group;
    }
  }
  if (!personal) throw new InputError('Could not verify a personal group for the SWSD user.');
  return personal;
}

async function findUser(client: SwsdClient, email: string) {
  let match: Record<string, unknown> | undefined;
  let total: number | undefined;
  let scanned = 0;
  const seen = new Map<number, number>();
  for (let page = 1; page <= 10; page++) {
    const { body, pagination, headers } = await client.get<unknown>('/users.json', { email, page, per_page: 100 });
    const rows = requireListArray(body);
    scanned += rows.length;
    if (rows.length > 100 || pagination.page !== page ||
      (total !== undefined && pagination.total !== undefined && total !== pagination.total)) break;
    total ??= pagination.total;
    for (const value of rows) {
      const user = unwrapRecord(value, 'user');
      const address = normalizedEmail(user?.email);
      const id = wireId(user?.id);
      if (!user || !address || !id) {
        throw new InputError('SWSD returned an invalid user during the assignee lookup.');
      }
      const priorPage = seen.get(id);
      if (priorPage !== undefined && priorPage !== page) {
        throw new InputError('SWSD repeated a user across assignee lookup pages.');
      }
      seen.set(id, page);
      if (address !== email) continue;
      if (match && (wireId(user.id) !== wireId(match.id) || JSON.stringify(user.group_ids) !== JSON.stringify(match.group_ids))) {
        throw new InputError('SWSD returned conflicting user records during the assignee lookup.');
      }
      match = user;
    }
    if (!pagination.has_more && !parseLinkHeader(headers.get('link')).has('next') &&
      (total === undefined || scanned === total)) return match;
    if (!pagination.has_more || pagination.page !== page || rows.length === 0 ||
      (pagination.next_page ?? page + 1) !== page + 1) break;
  }
  throw new InputError('Could not complete the assignee lookup within its pagination limit.');
}

export function matchesPersonalGroup(value: unknown, group: PersonalGroup): boolean {
  const assignee = record(value);
  if (!assignee || assignee.is_user === false || assignee.is_user === 'false') return false;
  if (assignee.group_id !== undefined && wireId(assignee.group_id) !== group.id) return false;
  const email = normalizedEmail(assignee.email);
  return email ? email === group.email
    : (assignee.is_user === true || assignee.is_user === 'true') && wireId(assignee.group_id) === group.id;
}
