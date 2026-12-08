import { MAX_PAGE } from '../schemas/limits.js';
import { positiveId } from './recordShape.js';

export interface PaginationMeta {
  page: number;
  per_page: number;
  total?: number;
  has_more: boolean;
  next_page?: number;
  page_limit_reached?: true;
}

export function hasUnscannedCandidates(pagination: Pick<PaginationMeta, 'has_more' | 'page_limit_reached'>): boolean {
  return pagination.has_more || pagination.page_limit_reached === true;
}

export function pageContinuation(next: number | undefined, limited = false) {
  if (limited || (next !== undefined && next > MAX_PAGE)) {
    return { has_more: false, page_limit_reached: true as const };
  }
  return { has_more: next !== undefined, next_page: next };
}

export function bodyPagination(page: number, per_page: number, length: number): PaginationMeta {
  return { page, per_page, ...pageContinuation(length >= per_page ? page + 1 : undefined) };
}

/** Keep upstream counts separate from matches after local filtering. */
export function withTotalScope(
  pagination: PaginationMeta,
  clientFilterApplied: boolean,
  hasServerFilter: boolean,
  matches: number,
  allPagesScanned = pagination.page === 1 && !hasUnscannedCandidates(pagination),
): PaginationMeta & { total_scope: 'upstream' | 'filtered' | 'tenant' | 'unknown'; matched_total: number | null } {
  return {
    ...pagination,
    total_scope: pagination.total === undefined ? 'unknown'
      : clientFilterApplied ? 'upstream' : hasServerFilter ? 'filtered' : 'tenant',
    matched_total: pagination.total === 0 ? 0
      : clientFilterApplied ? (allPagesScanned ? matches : null) : pagination.total ?? (allPagesScanned ? matches : null),
  };
}

// A quoted parameter can contain separators or escaped quotes (RFC 8288 §3).
const LINK_VALUE = /(?:^|,)\s*<([^>]*)>((?:[^,"<]|"(?:[^"\\]|\\.)*")*)/g;
const LINK_PARAMETER = /;\s*([^=;,\s]+)(?:\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;,\s]+)))?/g;

/** Parse the pagination relations without using their URLs for requests. */
export function parseLinkHeader(header: string | null | undefined): Map<string, string> {
  const links = new Map<string, string>();
  for (const [, target, parameters] of (header ?? '').matchAll(LINK_VALUE)) {
    let relations: string | undefined;
    let anchored = false;
    for (const [, name, quoted, token] of parameters!.matchAll(LINK_PARAMETER)) {
      if (name!.toLowerCase() === 'anchor') anchored = true;
      if (name!.toLowerCase() === 'rel') relations ??= quoted?.replace(/\\(.)/g, '$1') ?? token ?? '';
    }
    if (anchored) continue;
    for (const relation of relations?.trim().split(/\s+/) ?? []) {
      if (!relation) continue;
      const key = /^[a-z][a-z0-9.-]*$/i.test(relation) ? relation.toLowerCase() : relation;
      const prior = links.get(key);
      links.set(key, prior === undefined || prior === target ? target! : '');
    }
  }
  return links;
}

function nonnegativeInteger(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : undefined;
}

function paginationResource(path: string): string {
  const resource = path.replace(/\.(json|xml)$/, '');
  return resource.replace(/^\/setup\/(?=[^/]+$)/, '/');
}

function linkPage(link: string | undefined, collection?: URL): number | undefined {
  if (!link) return undefined;
  try {
    const url = new URL(link, collection ?? 'https://pagination.invalid/');
    if (collection && (url.origin !== collection.origin || paginationResource(url.pathname) !== paginationResource(collection.pathname))) {
      return undefined;
    }
    const pages = url.searchParams.getAll('page');
    return pages.length === 1 ? nonnegativeInteger(pages[0]!) : undefined;
  } catch {
    return undefined;
  }
}

function pageEvidence(headers: Headers, page: number, bodyLength: number, collection?: URL) {
  const count = nonnegativeInteger(headers.get('x-total-count'));
  const alternateCount = nonnegativeInteger(headers.get('x-total'));
  const size = nonnegativeInteger(headers.get('x-per-page')) || undefined;
  const pages = nonnegativeInteger(headers.get('x-total-pages'));
  const current = nonnegativeInteger(headers.get('x-current-page'));
  const links = parseLinkHeader(headers.get('link'));
  const next = linkPage(links.get('next'), collection);
  const last = linkPage(links.get('last'), collection);
  const prev = linkPage(links.get('prev'), collection);
  const first = linkPage(links.get('first'), collection);
  const emptyCollection = bodyLength === 0 && (count ?? 0) === 0 && (alternateCount ?? 0) === 0 &&
    (pages ?? 0) <= 1 && (last ?? 0) <= 1 && !links.has('next');
  const emptySentinel = page === 1 && emptyCollection;
  const lastPage = pages ?? last;
  const terminal = !links.has('next') && prev === page - 1 && (prev !== 0 || emptySentinel);
  const conflict = (headers.has('x-current-page') && current !== page && !(current === 0 && emptySentinel)) ||
    (count !== undefined && alternateCount !== undefined && count !== alternateCount) ||
    (pages !== undefined && last !== undefined && pages !== last) ||
    (headers.has('x-total-count') && count === undefined) || (headers.has('x-total') && alternateCount === undefined) ||
    (headers.has('x-per-page') && size === undefined) || (headers.has('x-total-pages') && pages === undefined) ||
    (pages === 0 && !emptyCollection) ||
    (links.has('last') && (last === undefined || (last === 0 && !emptyCollection))) ||
    (links.has('next') && next !== page + 1) ||
    (links.has('first') && first !== 1 && !(first === 0 && emptySentinel)) ||
    (links.has('prev') && (prev !== page - 1 || (prev === 0 && !emptySentinel))) ||
    (lastPage !== undefined && ((next !== undefined && next > lastPage) ||
      (terminal && page < lastPage) || (bodyLength > 0 && page > lastPage)));
  return {
    total: count ?? alternateCount, size, lastPage,
    current, pages, prev,
    next: next !== undefined && next > page ? next : undefined,
    positioned: current === page && page > 1 || lastPage !== undefined || next !== undefined || terminal,
    terminal,
    conflict,
  };
}

function contradictsBounds({ total, size, lastPage, explicitNext, positioned, page, startPage, rowsOnPage, rowsRead, exhausted }: {
  total?: number; size?: number; lastPage?: number; explicitNext?: number; page: number; startPage: number;
  positioned: boolean; rowsOnPage: number; rowsRead: number; exhausted: boolean;
}): boolean {
  if (size !== undefined && rowsOnPage > size) return true;
  if (rowsOnPage === 0 && (explicitNext !== undefined || (lastPage !== undefined &&
    (page < lastPage || (page > 1 && page === lastPage))))) return true;
  if (total === undefined) return false;
  if (rowsRead > total) return true;
  if (lastPage !== undefined && (lastPage > Math.max(1, total) || (size !== undefined && total > lastPage * size))) return true;
  // Each advertised page must have room for at least one row. Earlier pages
  // count toward this minimum only when paging is explicit.
  const earlierPages = positioned ? startPage - 1 : 0;
  const remainingPages = Math.max(0, (lastPage ?? explicitNext ?? page) - page);
  if (rowsOnPage > 0 && rowsRead + earlierPages + remainingPages > total) return true;
  if (size !== undefined && lastPage !== undefined && page <= lastPage &&
    total > rowsRead + ((startPage - 1) + (lastPage - page)) * size) return true;
  if (rowsOnPage === 0 && page === 1 && total > 0) return true;
  if (!exhausted) return false;
  if (startPage === 1) return rowsRead !== total;
  // Earlier pages can be short. Only the effective size bounds their maximum.
  return size !== undefined && total > (startPage - 1) * size + rowsRead;
}

export class PaginationIntegrityError extends Error {
  constructor() {
    super('SWSD returned contradictory pagination evidence. Retry the request.');
  }
}

export function extractPagination(
  responseHeaders: Headers,
  page: number,
  perPage: number,
  bodyLength: number,
  collection?: URL,
): PaginationMeta & { lastPage?: number } {
  const { total, size, lastPage, next, terminal, positioned, conflict } = pageEvidence(responseHeaders, page, bodyLength, collection);
  if (conflict) throw new PaginationIntegrityError();
  const effectiveSize = size ?? perPage;
  // The capacity of skipped pages cannot establish how many rows they held.
  const minimum = bodyLength + (positioned ? page - 1 : 0);
  const inferredMore = bodyLength > 0 && (total === undefined || minimum < total);
  const hasMore = next !== undefined || (lastPage !== undefined ? page < lastPage : !terminal && inferredMore);
  if (contradictsBounds({ total, size, lastPage, explicitNext: next, positioned, page, startPage: page, rowsOnPage: bodyLength,
    rowsRead: bodyLength, exhausted: !hasMore })) throw new PaginationIntegrityError();

  return {
    page, per_page: effectiveSize, total, lastPage, ...pageContinuation(hasMore ? next ?? page + 1 : undefined),
  };
}

interface PageResponse {
  pagination: PaginationMeta;
  headers: Headers;
  lastPage?: number;
  collection?: URL;
}

/** A current-page or size header alone cannot establish the page boundaries. */
export function hasPageBounds(response: PageResponse): boolean {
  const links = parseLinkHeader(response.headers.get('link'));
  return response.lastPage !== undefined || response.headers.has('x-total-pages') ||
    links.has('last') || links.has('next') || links.has('prev');
}

/** A stateless caller slice can use an upstream page only when its row offset is known. */
export function canUseRequestedPage(response: PageResponse, rows: number, requestedSize: number): boolean {
  const { page } = response.pagination;
  const { total, size, lastPage, next, terminal } = pageEvidence(response.headers, page, rows, response.collection);
  if (rows > requestedSize) return false;
  if (page === 1) {
    return (rows === 0 && total === 0) || ((size === undefined || size === requestedSize) &&
      (lastPage === 1 || (rows === requestedSize && hasPageBounds(response))));
  }
  if (size !== requestedSize || total === undefined) return false;
  const offset = (page - 1) * requestedSize;
  if (rows === 0) return lastPage !== undefined && page > lastPage && offset >= total;
  const finalPage = lastPage ?? (terminal ? page : undefined);
  // Capacity proves the offset only when there is no room for an earlier page to be short.
  return finalPage !== undefined && total === offset + rows + (finalPage - page) * size &&
    (rows === size || (finalPage === page && next === undefined));
}

/** A terminal body of the expected size can account for all slack in the collection. */
export function directoryTailProbe(response: PageResponse, rows: number, requestedSize: number) {
  const { page } = response.pagination;
  const { total, size, lastPage } = pageEvidence(response.headers, page, rows, response.collection);
  if (total === undefined || size !== requestedSize || lastPage === undefined ||
    page <= 1 || page >= lastPage || rows !== size || lastPage !== Math.ceil(total / size)) return undefined;
  return { page: lastPage, rows: total - (lastPage - 1) * size, total };
}

/** A whole-collection response cannot advertise an advancing page position. */
export function canContainWholeCollection(response: PageResponse, rows: number): boolean {
  const { page, total } = response.pagination;
  return !hasPageBounds(response) && !response.headers.has('x-per-page') &&
    (page === 1 || !response.headers.has('x-current-page')) && (total === undefined || total === rows);
}

export function hasPaginationHeaders(headers: Headers): boolean {
  return ['x-total-count', 'x-total', 'x-total-pages', 'x-per-page', 'x-current-page', 'link']
    .some(header => headers.has(header));
}

export function repeatsPage<T extends { id: number }>(first: readonly T[], next: readonly (T | null)[]): boolean {
  return first.length > 0 && first.length === next.length &&
    first.every((row, index) => row.id === next[index]?.id);
}

type IdentifiedRow = { id: number } | { uuid: string };

/** One instance per sequential collection, including each independent date stream. */
export class PageWalk {
  private readonly seen = new Set<number | string>();
  private expectedPage: number | undefined;
  private promisedPage?: number;
  private lastPage?: number;
  private total?: number;
  private size?: number;
  private positioned = false;
  private rowsRead = 0;
  private incomplete = false;

  constructor(private readonly startPage = 1, private readonly expectedCount: { min?: number; max?: number; total?: number } = {}) {
    this.expectedPage = startPage;
  }

  /** Supply one entry per wire row, with null for unreadable identities. */
  observe<T extends IdentifiedRow>(
    page: number, response: PageResponse, rows: readonly (T | null | undefined)[],
    { probeToEnd = response.collection !== undefined } = {},
  ) {
    const { pagination, headers, collection } = response;
    const evidence = pageEvidence(headers, page, rows.length, collection);
    const total = evidence.total ?? pagination.total;
    const last = evidence.lastPage ?? response.lastPage;
    const { min = 0, max = Infinity, total: expectedTotal = min === max ? min : undefined } = this.expectedCount;
    const retainedTotal = this.total ?? expectedTotal;
    this.rowsRead += rows.length;
    let conflict = evidence.conflict || page !== this.expectedPage || page !== pagination.page ||
      (retainedTotal !== undefined && total !== undefined && retainedTotal !== total) ||
      (this.lastPage !== undefined && last !== undefined && this.lastPage !== last) ||
      (this.size !== undefined && evidence.size !== undefined && this.size !== evidence.size);
    this.total ??= total;
    this.lastPage ??= last;
    this.size ??= evidence.size;
    this.positioned ||= evidence.positioned || last !== undefined;

    const size = this.size ?? pagination.per_page;
    const lastPage = this.lastPage;
    const knownTotal = this.total ?? expectedTotal;
    const fromBeginning = this.startPage === 1;
    const items: T[] = [];
    for (const row of rows) {
      const identity = row && ('id' in row ? positiveId(row.id) : row.uuid.trim());
      if (!row || !identity || this.seen.has(identity)) this.incomplete = true;
      else {
        this.seen.add(identity);
        items.push(row);
      }
    }
    const distinct = this.seen.size;

    // The HTTP client derives has_more per response. Only clients supplying
    // pagination directly can use it as independent continuation evidence.
    const clientPagination = collection === undefined ? pagination : undefined;
    const clientNext = clientPagination?.has_more ? clientPagination.next_page ?? page + 1 : undefined;
    const explicitNext = evidence.next ?? clientNext;
    this.positioned ||= explicitNext !== undefined;
    const fullPage = (this.size !== undefined || collection !== undefined) && rows.length >= size;
    // A count from this walk can imply continuation. A count from an earlier
    // probe only limits the fallback and constrains the final reconciliation.
    const inferredMore = this.total === undefined ? (fullPage || (probeToEnd && rows.length > 0)) &&
      (expectedTotal === undefined || this.rowsRead < expectedTotal)
      : rows.length > 0 && distinct + (this.positioned ? this.startPage - 1 : 0) < this.total;
    const hasMore = explicitNext !== undefined || (lastPage !== undefined ? page < lastPage
      : !evidence.terminal && (probeToEnd || clientPagination?.has_more !== false) && inferredMore);
    const next = hasMore ? explicitNext ?? page + 1 : undefined;
    const continuation = pageContinuation(next, clientPagination?.page_limit_reached);
    const exhausted = !hasUnscannedCandidates(continuation);
    conflict ||= (next !== undefined && next !== page + 1) || (evidence.terminal && hasMore) ||
      (lastPage !== undefined && ((next !== undefined && next > lastPage) || (page > lastPage && rows.length > 0))) ||
      contradictsBounds({ total: knownTotal, size: this.size, lastPage, explicitNext, positioned: this.positioned, page, startPage: this.startPage,
        rowsOnPage: rows.length, rowsRead: this.rowsRead, exhausted }) ||
      (rows.length === 0 && (hasMore || page === this.promisedPage || (page > 1 && lastPage !== undefined && page <= lastPage)));

    this.incomplete ||= conflict || (knownTotal !== undefined && (knownTotal < min || knownTotal > max || distinct > knownTotal ||
      (fromBeginning && exhausted && distinct !== knownTotal))) ||
      distinct > max || (fromBeginning && exhausted && distinct < min);
    this.expectedPage = conflict || items.length === 0 ? undefined : continuation.next_page;
    this.promisedPage = evidence.next;

    return {
      items, distinct, incomplete: this.incomplete, complete: fromBeginning && exhausted && !this.incomplete,
      nextPage: this.expectedPage, explicitNext, lastPage, advertisedSize: this.size, advertisedTotal: this.total,
      pagination: {
        page, per_page: size, total: this.incomplete ? undefined : knownTotal,
        ...(conflict ? pageContinuation(undefined) : continuation),
      } satisfies PaginationMeta,
    };
  }
}

/** Pagination for an identity lookup that definitively found no matching record. */
export function emptyPagination(page: number, per_page: number) {
  return withTotalScope({ page, per_page, total: 0, has_more: false }, false, true, 0, true);
}
