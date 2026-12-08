import type { SwsdClient } from '../swsd/client.js';
import { requireListArray } from '../swsd/list-helper.js';
import { PageWalk } from '../swsd/pagination.js';
import { normalizedEmail, record, wireId } from '../swsd/recordShape.js';
import { InputError } from './idResolver.js';

/** Requester IDs differ from user IDs. Never silently degrade to a page-local filter. */
export async function resolveRequesterIds(client: SwsdClient, email: string): Promise<number[]> {
  const wanted = email.trim().toLowerCase();
  const ids: number[] = [];
  const walk = new PageWalk();
  for (let page = 1; page <= 10; page++) {
    const response = await client.get<unknown>('/requesters.json', {
      email: wanted, page, per_page: 100,
    });
    const rows = requireListArray(response.body);
    if (rows.length > 100) break;
    const observed = walk.observe(page, response, rows.map(value => {
      const row = record(value);
      const address = normalizedEmail(row?.email) ?? normalizedEmail(row?.description);
      const id = wireId(row?.id);
      return address && id ? { id, address } : null;
    }), { probeToEnd: Boolean(response.collection) });
    for (const { id, address } of observed.items) {
      if (address === wanted) ids.push(id);
    }
    if (observed.complete) return ids;
    if (observed.incomplete || observed.nextPage === undefined) break;
  }
  throw new InputError('Could not verify a complete requester lookup. Check SWSD pagination or narrow the requester email before retrying.');
}
