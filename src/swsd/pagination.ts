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

const LINK_PART_RE = /<([^>]+)>\s*;\s*rel=(?:"([^"]+)"|([^;\s,]+))/g;

/** Parse the pagination relations without using their URLs for requests. */
export function parseLinkHeader(header: string | null | undefined): Map<string, string> {
  const links = new Map<string, string>();
  for (const match of (header ?? '').matchAll(LINK_PART_RE)) {
    for (const relation of (match[2] ?? match[3] ?? '').split(/\s+/)) {
      if (relation && match[1]) {
        const prior = links.get(relation);
        links.set(relation, prior === undefined || prior === match[1] ? match[1] : '');
      }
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
  const emptySentinel = page === 1 && bodyLength === 0 && (count ?? 0) === 0 && (alternateCount ?? 0) === 0 &&
    (pages ?? 0) <= 1 && (last ?? 0) <= 1 && !links.has('next');
  const lastPage = pages ?? last;
  const terminal = !links.has('next') && prev === page - 1 && (prev !== 0 || emptySentinel);
  const conflict = (headers.has('x-current-page') && current !== page && !(current === 0 && emptySentinel)) ||
    (count !== undefined && alternateCount !== undefined && count !== alternateCount) ||
    (pages !== undefined && last !== undefined && pages !== last) ||
    (headers.has('x-total-count') && count === undefined) || (headers.has('x-total') && alternateCount === undefined) ||
    (headers.has('x-per-page') && size === undefined) || (headers.has('x-total-pages') && pages === undefined) ||
    (pages === 0 && !emptySentinel && !(page > 1 && bodyLength === 0 && (count ?? alternateCount) === 0)) ||
    (links.has('last') && (last === undefined || (last === 0 && !emptySentinel))) ||
    (links.has('next') && next !== page + 1) ||
    (links.has('first') && first !== 1 && !(first === 0 && emptySentinel)) ||
    (links.has('prev') && (prev !== page - 1 || (prev === 0 && !emptySentinel))) ||
    (lastPage !== undefined && ((next !== undefined && next > lastPage) ||
      (terminal && page < lastPage) || (bodyLength > 0 && page > lastPage)));
  return {
    total: count ?? alternateCount, size, lastPage,
    next: next !== undefined && next > page ? next : undefined,
    terminal,
    conflict,
  };
}

function contradictsCount({ total, size, lastPage, startPage, rowsOnPage, rowsRead, exhausted }: {
  total?: number; size?: number; lastPage?: number; startPage: number;
  rowsOnPage: number; rowsRead: number; exhausted: boolean;
}): boolean {
  if (size !== undefined && rowsOnPage > size) return true;
  if (total === undefined) return false;
  if (rowsRead > total) return true;
  if (lastPage !== undefined && (lastPage > Math.max(1, total) || (size !== undefined && total > lastPage * size))) return true;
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

function partialWalkHasMore(
  rowsOnPage: number, rowsRead: number, skippedPages: number, size: number | undefined, total: number,
): boolean {
  // A full page can hide a tail when an earlier page was short. An empty page
  // ends the walk. A nonempty page must be short with enough confirmed capacity.
  return rowsOnPage > 0 && (size === undefined || rowsOnPage >= size || skippedPages * size + rowsRead < total);
}

export function extractPagination(
  responseHeaders: Headers,
  page: number,
  perPage: number,
  bodyLength: number,
  collection?: URL,
): PaginationMeta & { lastPage?: number } {
  const { total, size, lastPage, next, terminal, conflict } = pageEvidence(responseHeaders, page, bodyLength, collection);
  if (conflict) throw new PaginationIntegrityError();
  const effectiveSize = size ?? perPage;
  const inferredMore = total === undefined ? bodyLength >= effectiveSize
    : page === 1 ? bodyLength < total
      : partialWalkHasMore(bodyLength, bodyLength, page - 1, size, total);
  const hasMore = next !== undefined || (lastPage !== undefined ? page < lastPage : !terminal && inferredMore);
  if (contradictsCount({ total, size, lastPage, startPage: page, rowsOnPage: bodyLength,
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

export function hasPaginationHeaders(headers: Headers): boolean {
  return ['x-total-count', 'x-total', 'x-total-pages', 'x-per-page', 'x-current-page', 'link']
    .some(header => headers.has(header));
}

export function repeatsPage<T extends { id: number }>(first: readonly T[], next: readonly (T | null)[]): boolean {
  return first.length > 0 && first.length === next.length &&
    first.every((row, index) => row.id === next[index]?.id);
}

/** One instance per sequential collection, including each independent date stream. */
export class PageWalk {
  private readonly seen = new Set<number>();
  private expectedPage: number | undefined;
  private promisedPage?: number;
  private lastPage?: number;
  private total?: number;
  private size?: number;
  private rowsRead = 0;
  private incomplete = false;

  constructor(private readonly startPage = 1, private readonly expectedCount: { min?: number; max?: number; total?: number } = {}) {
    this.expectedPage = startPage;
  }

  /** Supply one entry per wire row, with null for unreadable identities. */
  observe<T extends { id: number }>(
    page: number, response: PageResponse, rows: readonly (T | null | undefined)[], { probeToEnd = false } = {},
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

    const size = this.size ?? pagination.per_page;
    const lastPage = this.lastPage;
    const knownTotal = this.total ?? expectedTotal;
    const fromBeginning = this.startPage === 1;
    const items: T[] = [];
    for (const row of rows) {
      if (!row || !positiveId(row.id) || this.seen.has(row.id)) this.incomplete = true;
      else {
        this.seen.add(row.id);
        items.push(row);
      }
    }
    const distinct = this.seen.size;

    // The HTTP client derives has_more per response. Only clients supplying
    // pagination directly can use it as independent continuation evidence.
    const clientPagination = collection === undefined ? pagination : undefined;
    const clientNext = clientPagination?.has_more ? clientPagination.next_page ?? page + 1 : undefined;
    const explicitNext = evidence.next ?? clientNext;
    const fullPage = (this.size !== undefined || collection !== undefined) && rows.length >= size;
    // A count from this walk can imply continuation. A count from an earlier
    // probe only limits the fallback and constrains the final reconciliation.
    const inferredMore = this.total === undefined ? (fullPage || (probeToEnd && rows.length > 0)) &&
      (expectedTotal === undefined || this.rowsRead < expectedTotal)
      : fromBeginning ? distinct < this.total
        : partialWalkHasMore(rows.length, distinct, this.startPage - 1, conflict ? undefined : this.size, this.total);
    const hasMore = explicitNext !== undefined || (lastPage !== undefined ? page < lastPage
      : !evidence.terminal && (probeToEnd || clientPagination?.has_more !== false) && inferredMore);
    const next = hasMore ? explicitNext ?? page + 1 : undefined;
    const continuation = pageContinuation(next, clientPagination?.page_limit_reached);
    const exhausted = !hasUnscannedCandidates(continuation);
    conflict ||= (next !== undefined && next !== page + 1) || (evidence.terminal && hasMore) ||
      (lastPage !== undefined && ((next !== undefined && next > lastPage) || (page > lastPage && rows.length > 0))) ||
      contradictsCount({ total: knownTotal, size: this.size, lastPage, startPage: this.startPage,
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
