import type { ListLookupInput } from '../../schemas/lookup.js';
import { PaginationOutput } from '../../schemas/output.js';
import type { SwsdClient } from '../../swsd/client.js';
import { fetchAndMap, requireListArray } from '../../swsd/list-helper.js';
import { observePageBounds } from '../../swsd/pagination.js';
import { positiveId } from '../../swsd/recordShape.js';
import { InputError } from '../../utils/idResolver.js';

const ROW_LIMIT = 2_000;
const PAGE_LIMIT = 101;

export const DirectorySearchPagination = PaginationOutput.extend({
  total: PaginationOutput.shape.total.describe('Exact number of name matches when searching, otherwise the count supplied by SWSD.'),
});

export const DIRECTORY_SEARCH_HELP = ' Name search scans up to 2,000 directory rows, then paginates the case-insensitive substring matches.';

export async function listDirectory<T extends { id: number; name: string }>(
  client: SwsdClient, path: string, map: (row: unknown) => T | null, input: ListLookupInput,
) {
  const query = input.query?.trim().toLowerCase();
  if (!query) return fetchAndMap(client, path, map, { page: input.page, per_page: input.per_page });

  let bounds: { total?: number; lastPage?: number } = {};
  const seen = new Set<number>();
  const matches: T[] = [];
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const { body, pagination, headers, lastPage } = await client.get<unknown>(path, { page, per_page: 100 });
    const rows = requireListArray(body);
    const observed = observePageBounds(bounds, { pagination, headers, lastPage }, seen.size + rows.length);
    const { total, conflict, more } = observed;
    bounds = observed;
    if ((pagination.total ?? 0) > ROW_LIMIT || seen.size + rows.length > ROW_LIMIT) break;
    if (conflict || pagination.page !== page || rows.length > Math.min(100, pagination.per_page) ||
      (!rows.length && page > 1 && observed.lastPage !== undefined && page <= observed.lastPage)) {
      throw new InputError('SWSD returned inconsistent directory pagination. Retry the search.');
    }
    for (const row of rows) {
      const entry = map(row);
      if (!entry || !positiveId(entry.id) || !entry.name.trim() || seen.has(entry.id)) {
        throw new InputError('SWSD returned an unreadable or repeated directory record. Retry the search.');
      }
      seen.add(entry.id);
      if (entry.name.toLowerCase().includes(query)) matches.push(entry);
    }
    if (total !== undefined && (seen.size > total || (seen.size === total && more))) {
      throw new InputError('SWSD returned inconsistent directory pagination. Retry the search.');
    }
    if (!more) {
      if (total !== undefined && total !== seen.size) {
        throw new InputError('SWSD returned an incomplete directory. Retry the search.');
      }
      const offset = (input.page - 1) * input.per_page;
      const has_more = offset + input.per_page < matches.length;
      return {
        items: matches.slice(offset, offset + input.per_page),
        pagination: { page: input.page, per_page: input.per_page, total: matches.length, has_more,
          ...(has_more ? { next_page: input.page + 1 } : {}) },
      };
    }
    if (!rows.length || (pagination.next_page ?? page + 1) !== page + 1) {
      throw new InputError('SWSD returned discontinuous directory pagination. Retry the search.');
    }
  }

  throw new InputError('Directory search exceeded its limit of 2,000 rows or 101 requests. Browse with page and per_page.');
}
