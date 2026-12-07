import type { SwsdClient } from '../swsd/client.js';
import { requireListArray } from '../swsd/list-helper.js';
import { observePageBounds } from '../swsd/pagination.js';
import { normalizedEmail, record, wireId } from '../swsd/recordShape.js';
import { InputError } from './idResolver.js';

/** Requester IDs differ from user IDs. Never silently degrade to a page-local filter. */
export async function resolveRequesterIds(client: SwsdClient, email: string): Promise<number[]> {
  const wanted = email.trim().toLowerCase();
  const ids: number[] = [];
  const seen = new Map<number, string>();
  let overlap = false;
  let bounds: { total?: number; lastPage?: number } = {};
  for (let page = 1; page <= 10; page++) {
    const { body, pagination, headers, lastPage } = await client.get<unknown>('/requesters.json', {
      email: wanted, page, per_page: 100,
    });
    const rows = requireListArray(body);
    if (pagination.page !== page || rows.length > Math.min(100, pagination.per_page)) break;
    const before = seen.size;
    for (const value of rows) {
      const row = record(value);
      const address = normalizedEmail(row?.email) ?? normalizedEmail(row?.description);
      const id = wireId(row?.id);
      if (!address || !id || (seen.has(id) && seen.get(id) !== address)) {
        throw new InputError('SWSD returned an unreadable or conflicting requester. Check the requester directory before retrying.');
      }
      if (seen.has(id)) {
        overlap = true;
        continue;
      }
      seen.set(id, address);
      if (address === wanted) ids.push(id);
    }
    const observed = observePageBounds(bounds, { pagination, headers, lastPage }, seen.size);
    const { total, conflict, more } = observed;
    bounds = observed;
    if (conflict || (rows.length && seen.size === before) ||
      (!rows.length && page > 1 && observed.lastPage !== undefined && page <= observed.lastPage)) break;
    const complete = total === undefined ? !overlap || ids.length > 0 : seen.size === total;
    if (!more && complete) return ids;
    if (!more || !rows.length || (total !== undefined && seen.size >= total) ||
      (pagination.next_page ?? page + 1) !== page + 1) break;
  }
  throw new InputError('Could not verify a complete requester lookup. Check SWSD pagination or narrow the requester email before retrying.');
}
