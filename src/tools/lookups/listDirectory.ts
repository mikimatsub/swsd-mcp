import type { ListLookupInput } from '../../schemas/lookup.js';
import { PaginationOutput } from '../../schemas/output.js';
import type { SwsdClient } from '../../swsd/client.js';
import { requireListArray } from '../../swsd/list-helper.js';
import { toGroupSummary } from '../../swsd/mappers/lookup.js';
import { hasPaginationHeaders, pageContinuation, PageWalk, repeatsPage } from '../../swsd/pagination.js';
import { InputError } from '../../utils/idResolver.js';

const ROW_LIMIT = 10_000;
const REQUEST_LIMIT = 101;
const SCAN_SIZE = 100;
const inconsistent = 'SWSD returned inconsistent directory pagination or unreadable records. Retry the request.';

export const DirectorySearchPagination = PaginationOutput.extend({
  total: PaginationOutput.shape.total.describe('Exact number of name matches when searching, otherwise a verified collection count when available.'),
});

export const DIRECTORY_SEARCH_HELP = ' Name search scans up to 10,000 directory rows, then paginates the case-insensitive substring matches.';

export async function resolveTeamByName(client: SwsdClient, name: string) {
  const wanted = name.trim().toLowerCase();
  const { items, pagination } = await listDirectory(client, '/groups.json', toGroupSummary, { page: 1, per_page: 2 }, {
    matches: group => group.name.trim().toLowerCase() === wanted && group.is_user !== true,
  });
  if (pagination.total === 0) throw new InputError('No assignment team matches the supplied group name.');
  if (pagination.total !== 1) throw new InputError('The supplied group name is ambiguous. Use a verified assignment team ID.');
  const [group] = items;
  if (group?.is_user !== false) throw new InputError('SWSD did not verify the matching group as an assignment team.');
  return group;
}

export async function listDirectory<T extends { id: number; name: string }>(
  client: SwsdClient, path: string, map: (row: unknown) => T | null, input: ListLookupInput,
  options: { nativeName?: boolean; matches?: (item: T) => boolean; repeatedHeaderlessPageIsComplete?: boolean } = {},
) {
  const query = input.query?.trim().toLowerCase();
  const native = options.nativeName && input.query ? { name: input.query } : {};
  const matches = options.matches ?? (query && !options.nativeName
    ? (item: T) => item.name.toLowerCase().includes(query) : undefined);
  const knownFullCollection = options.repeatedHeaderlessPageIsComplete;
  const read = async (page: number, per_page: number) => {
    const response = await client.get<unknown>(path, { ...native, page, per_page });
    const rows = requireListArray(response.body).map(row => {
      const entry = map(row);
      return entry?.name.trim() ? entry : null;
    });
    return { response, rows };
  };
  let requests = 0;
  if (!matches && !knownFullCollection) {
    const { response, rows } = await read(input.page, input.per_page);
    requests++;
    const walk = new PageWalk(input.page);
    const observed = walk.observe(input.page, response, rows, { probeToEnd: true });
    if (observed.incomplete) throw new InputError(inconsistent);
    if (rows.length <= observed.pagination.per_page) {
      if (observed.nextPage !== undefined && observed.advertisedTotal === undefined &&
        observed.lastPage === undefined && observed.explicitNext === undefined) {
        const next = await read(observed.nextPage, input.per_page);
        const second = walk.observe(observed.nextPage, next.response, next.rows, { probeToEnd: true });
        if (second.incomplete) throw new InputError(inconsistent);
        if (next.rows.length === 0) {
          return { items: observed.items, pagination: { ...observed.pagination, has_more: false, next_page: undefined,
            total: input.page === 1 ? observed.distinct : observed.pagination.total } };
        }
      }
      return { items: observed.items, pagination: observed.pagination };
    }
    // An endpoint may ignore the requested size. Establish the collection
    // from its beginning before applying the caller's page boundaries.
  }

  const walk = new PageWalk();
  const items: T[] = [];
  const offset = (input.page - 1) * input.per_page;
  let matchCount = 0;
  let firstHeaderless: T[] | undefined;
  const slice = () => ({
    items, pagination: { page: input.page, per_page: input.per_page, total: matchCount,
      ...(offset + input.per_page < matchCount ? pageContinuation(input.page + 1) : { has_more: false }) },
  });
  const collect = (rows: T[]) => {
    for (const item of rows) {
      if (matches && !matches(item)) continue;
      if (matchCount >= offset && items.length < input.per_page) items.push(item);
      matchCount++;
    }
  };
  const rowLimit = () => new InputError('Directory search exceeded its 10,000-row limit. Browse with page and per_page.');
  for (let page = 1; requests < REQUEST_LIMIT; page++, requests++) {
    const { response, rows } = await read(page, SCAN_SIZE);
    if ((response.pagination.total ?? 0) > ROW_LIMIT || rows.length > ROW_LIMIT) throw rowLimit();
    // Only the verified category endpoint can use a repeated headerless page
    // as proof the first response contained the full collection.
    if (page === 2 && firstHeaderless && !hasPaginationHeaders(response.headers) && repeatsPage(firstHeaderless, rows)) return slice();
    const observed = walk.observe(page, response, rows, { probeToEnd: true });
    if (observed.distinct > ROW_LIMIT || (observed.advertisedTotal ?? 0) > ROW_LIMIT) throw rowLimit();
    if (observed.incomplete) throw new InputError(inconsistent);
    if (page === 1 && knownFullCollection && !hasPaginationHeaders(response.headers)) firstHeaderless = observed.items;
    collect(observed.items);
    if (observed.complete) return slice();
    if (observed.nextPage === undefined) break;
  }
  throw new InputError('Directory search exceeded its 101-request limit. Browse with page and per_page.');
}
