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

function hasPageBounds(headers: Headers): boolean {
  return ['x-total-pages', 'x-per-page', 'link'].some(header => headers.has(header));
}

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
  options: { nativeName?: boolean; shortUnpaged?: boolean; matches?: (item: T) => boolean } = {},
) {
  const query = input.query?.trim().toLowerCase();
  const native = options.nativeName && input.query ? { name: input.query } : {};
  const matches = options.matches ?? (query && !options.nativeName
    ? (item: T) => item.name.toLowerCase().includes(query) : undefined);
  const read = async (page: number, per_page: number) => {
    const response = await client.get<unknown>(path, { ...native, page, per_page });
    const rows = requireListArray(response.body).map(row => {
      const entry = map(row);
      return entry?.name.trim() ? entry : null;
    });
    return { response, rows };
  };
  const size = matches ? SCAN_SIZE : input.per_page;
  const requested = !matches ? await read(input.page, size) : undefined;
  // With only a count, an empty later page might be the upstream tail after
  // page one returned the entire collection. Reconstruct the caller's offset.
  if (requested && hasPaginationHeaders(requested.response.headers) && requested.rows.length <= requested.response.pagination.per_page &&
    (requested.response.headers.has('x-total-pages') || requested.response.headers.has('link') ||
      requested.response.pagination.total === 0 ||
      (requested.rows.length > 0 && hasPageBounds(requested.response.headers)) ||
      (requested.rows.length > 0 && requested.rows.length !== requested.response.pagination.total))) {
    const observed = new PageWalk(input.page).observe(input.page, requested.response, requested.rows);
    if (observed.incomplete) throw new InputError(inconsistent);
    return { items: observed.items, pagination: observed.pagination };
  }

  const walk = new PageWalk();
  const items: T[] = [];
  const offset = (input.page - 1) * input.per_page;
  let matchCount = 0;
  let firstUnbounded: T[] | undefined;
  let firstComplete = false;
  const end = offset + input.per_page;
  const slice = (complete: boolean) => ({
    items, pagination: { page: input.page, per_page: input.per_page, total: complete ? matchCount : undefined,
      ...(!complete || end < matchCount ? pageContinuation(input.page + 1) : { has_more: false }) },
  });
  const collect = (rows: T[]) => {
    for (const item of rows) {
      if (matches && !matches(item)) continue;
      if (matchCount >= offset && items.length < input.per_page) items.push(item);
      matchCount++;
    }
  };
  const verifyPrefetched = (page: number, total: number, repeatable?: T[]) => {
    if (!requested || input.page <= page) return;
    const advertised = requested.response.pagination.total;
    if ((advertised !== undefined && advertised !== total) || (requested.rows.length &&
      (!repeatable || hasPageBounds(requested.response.headers) || !repeatsPage(repeatable, requested.rows)))) {
      throw new InputError(inconsistent);
    }
  };
  const rowLimit = () => new InputError('Directory search exceeded its 10,000-row limit. Browse with page and per_page.');
  let requests = requested ? 1 : 0;
  for (let page = 1; ; page++) {
    const cached = page === input.page ? requested : undefined;
    if (!cached && requests++ >= REQUEST_LIMIT) break;
    const { response, rows } = cached ?? await read(page, size);
    const headerless = !hasPaginationHeaders(response.headers);
    const total = response.pagination.total;
    const mayIgnorePage = !hasPageBounds(response.headers) && (total === undefined || total === rows.length);
    if (matches && ((total ?? 0) > ROW_LIMIT || rows.length > ROW_LIMIT)) throw rowLimit();
    if (page === 2 && firstUnbounded && mayIgnorePage && repeatsPage(firstUnbounded, rows)) {
      verifyPrefetched(page, firstUnbounded.length, firstUnbounded);
      return slice(true);
    }
    if (firstComplete && firstUnbounded) {
      if (rows.length || (total !== undefined && total !== firstUnbounded.length)) {
        throw new InputError(inconsistent);
      }
      verifyPrefetched(page, firstUnbounded.length);
      return slice(true);
    }
    // The roles endpoint has an observed short unpaged shape. Other directory
    // reads verify a short page with the same probe used for oversized pages.
    const laterRows = input.page > 1 && requested?.rows.length;
    const shortFirst = options.shortUnpaged && page === 1 && headerless && rows.length < size &&
      (!requested || input.page === 1 || (rows.every(row => row !== null) && repeatsPage(rows, requested.rows)));
    const observed = walk.observe(page, response, rows, { probeToEnd: !shortFirst });
    if (matches && (observed.distinct > ROW_LIMIT || (observed.advertisedTotal ?? 0) > ROW_LIMIT)) throw rowLimit();
    if (observed.incomplete || (page === 1 && rows.length === 0 && laterRows)) throw new InputError(inconsistent);
    if (page === 1 && mayIgnorePage) firstUnbounded = observed.items;
    collect(observed.items);
    if (observed.complete) {
      if (page === 1 && firstUnbounded && rows.length > size) {
        // A count can describe the entire body without confirming the requested size or offset.
        firstComplete = true;
        continue;
      }
      verifyPrefetched(page, observed.distinct, firstUnbounded);
      return slice(true);
    }
    if (!matches && page > 1 && matchCount > end) return slice(false);
    if (observed.nextPage === undefined) break;
  }
  throw new InputError(matches ? 'Directory search exceeded its 101-request limit. Browse with page and per_page.'
    : 'Could not verify this directory page within its 101-request limit. Try a larger per_page.');
}
