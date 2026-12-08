import type { SwsdClient } from '../swsd/client.js';
import { requireListArray } from '../swsd/list-helper.js';
import { PageWalk } from '../swsd/pagination.js';
import { groupRecord, normalizedEmail, record, unwrapRecord, wireId } from '../swsd/recordShape.js';
import { InputError } from './idResolver.js';

export interface PersonalGroup {
  email: string;
  id: number;
  userId: number;
}

export async function resolvePersonalGroup(
  client: SwsdClient, email: string, currentUser?: Record<string, unknown>,
): Promise<PersonalGroup | null> {
  const wanted = email.trim().toLowerCase();
  const user = currentUser && Object.hasOwn(currentUser, 'group_ids')
    ? currentUser : await findUser(client, wanted);
  if (currentUser && (!user || wireId(user.id) !== wireId(currentUser.id) || normalizedEmail(user.email) !== wanted)) {
    throw new InputError('Could not verify memberships for the authenticated SWSD user.');
  }
  if (!user) return null;
  const userId = wireId(user.id);
  if (!userId) throw new InputError('SWSD returned an invalid user ID during personal group lookup.');
  const memberships = Array.isArray(user.group_ids) ? user.group_ids.map(wireId) : undefined;
  if (!memberships || !memberships.every(id => id !== undefined)) {
    throw new InputError('The SWSD user has invalid group memberships. Check the user directory.');
  }
  const ids = [...new Set(memberships)];
  if (ids.length > 100) throw new InputError('Personal group lookup exceeded the 100-membership limit.');
  let personal: PersonalGroup | undefined;
  // Stop scheduling detail reads on the first failed batch.
  for (let start = 0; start < ids.length; start += 4) {
    const groups = await Promise.all(ids.slice(start, start + 4).map(async id => {
      const { body } = await client.get<unknown>(`/groups/${id}.json`, undefined, undefined, { detail: true });
      const group = groupRecord(body);
      if (!group || group.id !== id || group.isUser === undefined ||
        (group.isUser && (normalizedEmail(group.raw.email) !== wanted ||
          (group.userId !== undefined && group.userId !== userId)))) {
        throw new InputError('SWSD returned an invalid group during personal group lookup.');
      }
      return group.isUser ? { id, email: wanted, userId } : undefined;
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
  const walk = new PageWalk();
  for (let page = 1; page <= 10; page++) {
    const response = await client.get<unknown>('/users.json', { email, page, per_page: 100 });
    const rows = requireListArray(response.body);
    if (rows.length > 100) throw new InputError('SWSD returned an oversized page during the assignee lookup.');
    const observed = walk.observe(page, response, rows.map(value => {
      const user = unwrapRecord(value, 'user');
      const address = normalizedEmail(user?.email);
      const id = wireId(user?.id);
      if (!user || !address || !id) {
        throw new InputError('SWSD returned an invalid user during the assignee lookup.');
      }
      return { user, address, id };
    }), { probeToEnd: Boolean(response.collection) });
    for (const { user, address } of observed.items) {
      if (address !== email) continue;
      if (match) {
        throw new InputError('SWSD returned conflicting user records during the assignee lookup.');
      }
      match = user;
    }
    if (observed.complete) return match;
    if (observed.incomplete) throw new InputError('SWSD returned inconsistent pagination during the assignee lookup.');
    if (observed.nextPage === undefined) break;
  }
  throw new InputError('Could not complete the assignee lookup within its pagination limit.');
}

export function matchesPersonalGroup(value: unknown, group: PersonalGroup): boolean {
  const assignee = record(value);
  if (!assignee || assignee.is_user === false || assignee.is_user === 'false') return false;
  if (assignee.group_id !== undefined && wireId(assignee.group_id) !== group.id) return false;
  if (assignee.id !== undefined) {
    const id = wireId(assignee.id);
    if (id !== group.userId && (assignee.group_id !== undefined || id !== group.id)) return false;
  }
  const email = normalizedEmail(assignee.email);
  return email ? email === group.email
    : (assignee.is_user === true || assignee.is_user === 'true') && wireId(assignee.group_id) === group.id;
}
