import type { ListLookupInput } from '../../schemas/lookup.js';
import { PaginationOutput } from '../../schemas/output.js';
import type { SwsdClient } from '../../swsd/client.js';
import { requireListArray } from '../../swsd/list-helper.js';
import { toGroupSummary } from '../../swsd/mappers/lookup.js';
import { canContainWholeCollection, canUseRequestedPage, directoryTailProbe, hasPaginationHeaders, pageContinuation, PageWalk, repeatsPage } from '../../swsd/pagination.js';
import { InputError } from '../../utils/idResolver.js';
import { nameMatch } from '../../utils/nameMatch.js';

const ROW_LIMIT = 10_000;
const REQUEST_LIMIT = 101;
const SCAN_SIZE = 100;
const inconsistent = 'SWSD returned inconsistent directory pagination or unreadable records. Retry the request.';

export const DirectorySearchPagination = PaginationOutput.extend({
  total: PaginationOutput.shape.total.describe('Exact number of name matches when searching, otherwise a verified collection count when available.'),
});

export const DIRECTORY_SEARCH_HELP = ' Name search scans up to 10,000 directory rows, then paginates the case-insensitive substring matches.';
export const RANKED_DIRECTORY_SEARCH_HELP = ' Name search scans up to 10,000 directory rows and ranks exact name token matches first. Name substrings also match.';

export function rankDirectoryName(query: string) {
  const rankName = nameMatch(query);
  const substring = query.toLowerCase();
  return (item: { name: string }) => rankName(item.name) || (item.name.toLowerCase().includes(substring) ? 1 : 0);
}

export async function resolveTeamByName(client: SwsdClient, name: string) {
  const rankName = nameMatch(name);
  const { items, pagination } = await listDirectory(client, '/groups.json', toGroupSummary, { page: 1, per_page: 2 }, {
    matches: group => rankName(group.name) === 2 && group.is_user !== true,
  });
  if (pagination.total === 0) throw new InputError('No assignment team matches the supplied group name.');
  if (pagination.total !== 1) throw new InputError('The supplied group name is ambiguous. Use a verified assignment team ID.');
  const [group] = items;
  if (group?.is_user !== false) throw new InputError('SWSD did not verify the matching group as an assignment team.');
  return group;
}

export async function listDirectory<T extends { id: number; name: string }>(
  client: SwsdClient, path: string, map: (row: unknown) => T | null, input: ListLookupInput,
  options: { nativeName?: boolean; mayIgnorePage?: boolean; shortUnpaged?: boolean; matches?: (item: T) => boolean;
    rank?: (item: T) => number } = {},
) {
  const query = input.query?.trim().toLowerCase();
  const native = options.nativeName && input.query ? { name: input.query } : {};
  const matches = options.matches ?? (query && !options.nativeName
    ? (item: T) => item.name.toLowerCase().includes(query) : undefined);
  const searching = Boolean(matches || options.rank);
  const read = async (page: number, per_page: number) => {
    const response = await client.get<unknown>(path, { ...native, page, per_page });
    const rows = requireListArray(response.body).map(row => {
      const entry = map(row);
      return entry?.name.trim() ? entry : null;
    });
    return { response, rows };
  };
  const size = searching ? SCAN_SIZE : input.per_page;
  const requested = !searching ? await read(input.page, size) : undefined;
  // Every continuation uses caller row offsets. A short upstream tail can
  // straddle caller pages when earlier upstream pages used another size.
  if (requested && canUseRequestedPage(requested.response, requested.rows.length, size)) {
    const observed = new PageWalk(input.page).observe(input.page, requested.response, requested.rows);
    if (observed.incomplete) throw new InputError(inconsistent);
    return { items: observed.items, pagination: observed.pagination, rowsScanned: requested.rows.length };
  }
  const probe = requested && directoryTailProbe(requested.response, requested.rows.length, size);
  const tail = probe && await read(probe.page, size);
  if (requested && probe && tail && tail.rows.length === probe.rows &&
    tail.response.pagination.total === probe.total && canUseRequestedPage(tail.response, tail.rows.length, size)) {
    const terminal = new PageWalk(probe.page).observe(probe.page, tail.response, tail.rows);
    const observed = new PageWalk(input.page).observe(input.page, requested.response, requested.rows);
    const tailIds = new Set(terminal.items.map(row => row.id));
    if (terminal.incomplete || observed.incomplete || observed.items.some(row => tailIds.has(row.id))) throw new InputError(inconsistent);
    return { items: observed.items, pagination: observed.pagination, rowsScanned: requested.rows.length + tail.rows.length };
  }

  const walk = new PageWalk();
  const items: T[] = [];
  const ranked: { item: T; rank: number }[] = [];
  const offset = (input.page - 1) * input.per_page;
  let matchCount = 0;
  let firstUnbounded: T[] | undefined;
  let firstComplete = false;
  const end = offset + input.per_page;
  const slice = (complete: boolean) => ({
    items: options.rank ? ranked.sort((a, b) => b.rank - a.rank).slice(offset, end).map(entry => entry.item) : items,
    rowsScanned: scanned,
    pagination: { page: input.page, per_page: input.per_page, total: complete ? matchCount : undefined,
      ...(!complete || end < matchCount ? pageContinuation(input.page + 1) : { has_more: false }) },
  });
  const collect = (rows: T[]) => {
    scanned += rows.length;
    for (const item of rows) {
      if (options.rank) {
        const rank = options.rank(item);
        if (!rank) continue;
        ranked.push({ item, rank });
      } else {
        if (matches && !matches(item)) continue;
        if (matchCount >= offset && items.length < input.per_page) items.push(item);
      }
      matchCount++;
    }
  };
  const verifyPrefetched = (page: number, total: number, repeatable?: T[]) => {
    if (!requested || input.page <= page) return;
    const advertised = requested.response.pagination.total;
    if ((advertised !== undefined && advertised !== total) || (requested.rows.length &&
      (!repeatable || !canContainWholeCollection(requested.response, requested.rows.length) ||
        !repeatsPage(repeatable, requested.rows)))) {
      throw new InputError(inconsistent);
    }
  };
  const rowLimit = () => new InputError('Directory search exceeded its 10,000-row limit. Browse with page and per_page.');
  let scanned = 0;
  let requests = Number(Boolean(requested)) + Number(Boolean(tail));
  for (let page = 1; ; page++) {
    const cached = page === input.page ? requested : page === probe?.page ? tail : undefined;
    if (!cached && requests++ >= REQUEST_LIMIT) break;
    const { response, rows } = cached ?? await read(page, size);
    const headerless = !hasPaginationHeaders(response.headers);
    const total = response.pagination.total;
    const prefetchedTotal = requested?.response.pagination.total;
    if (total !== undefined && prefetchedTotal !== undefined && total !== prefetchedTotal) throw new InputError(inconsistent);
    const mayIgnorePage = canContainWholeCollection(response, rows.length);
    if (searching && ((total ?? 0) > ROW_LIMIT || rows.length > ROW_LIMIT)) throw rowLimit();
    if (page === 2 && firstUnbounded && mayIgnorePage && repeatsPage(firstUnbounded, rows) &&
      (options.mayIgnorePage || firstComplete || total === rows.length)) {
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
    if (searching && (observed.distinct > ROW_LIMIT || (observed.advertisedTotal ?? 0) > ROW_LIMIT)) throw rowLimit();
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
    if (!searching && page > 1 && matchCount > end) return slice(false);
    if (observed.nextPage === undefined) break;
  }
  throw new InputError(searching ? 'Directory search exceeded its 101-request limit. Browse with page and per_page.'
    : 'Could not verify this directory page within its 101-request limit. Try a larger per_page.');
}
