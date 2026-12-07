import type { ListLookupInput } from '../../schemas/lookup.js';
import { PaginationOutput } from '../../schemas/output.js';
import type { SwsdClient } from '../../swsd/client.js';
import { fetchAndMap, requireListArray } from '../../swsd/list-helper.js';
import { PageWalk } from '../../swsd/pagination.js';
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

  const walk = new PageWalk();
  const matches: T[] = [];
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const response = await client.get<unknown>(path, { page, per_page: 100 });
    const rows = requireListArray(response.body);
    if ((response.pagination.total ?? 0) > ROW_LIMIT) break;
    if (rows.length > 100) throw new InputError('SWSD returned too many records on one directory page. Retry the search.');
    const observed = walk.observe(page, response, rows.map(row => {
      const entry = map(row);
      return entry?.name.trim() ? entry : null;
    }));
    if (observed.distinct > ROW_LIMIT) break;
    if (observed.incomplete) {
      throw new InputError('SWSD returned inconsistent directory pagination. Retry the search.');
    }
    matches.push(...observed.items.filter(entry => entry.name.toLowerCase().includes(query)));
    if (observed.complete) {
      const offset = (input.page - 1) * input.per_page;
      const has_more = offset + input.per_page < matches.length;
      return {
        items: matches.slice(offset, offset + input.per_page),
        pagination: { page: input.page, per_page: input.per_page, total: matches.length, has_more,
          ...(has_more ? { next_page: input.page + 1 } : {}) },
      };
    }
    if (observed.nextPage === undefined) break;
  }

  throw new InputError('Directory search exceeded its limit of 2,000 rows or 101 requests. Browse with page and per_page.');
}
