import { positiveId } from './recordShape.js';

export interface PaginationMeta {
  page: number;
  per_page: number;
  total?: number;
  has_more: boolean;
  next_page?: number;
}

/** Keep upstream counts separate from matches after local filtering. */
export function withTotalScope(
  pagination: PaginationMeta,
  clientFilterApplied: boolean,
  hasServerFilter: boolean,
  matches: number,
  allPagesScanned = pagination.page === 1 && !pagination.has_more,
): PaginationMeta & { total_scope: 'upstream' | 'filtered' | 'tenant' | 'unknown'; matched_total: number | null } {
  return {
    ...pagination,
    total_scope: pagination.total === undefined ? 'unknown'
      : clientFilterApplied ? 'upstream' : hasServerFilter ? 'filtered' : 'tenant',
    matched_total: clientFilterApplied ? (allPagesScanned ? matches : null) : pagination.total ?? (allPagesScanned ? matches : null),
  };
}

const LINK_PART_RE = /<([^>]+)>\s*;\s*rel=(?:"([^"]+)"|([^;\s,]+))/g;

/** Parse the pagination relations without using their URLs for requests. */
export function parseLinkHeader(header: string | null | undefined): Map<string, string> {
  const links = new Map<string, string>();
  for (const match of (header ?? '').matchAll(LINK_PART_RE)) {
    for (const relation of (match[2] ?? match[3] ?? '').split(/\s+/)) {
      if (relation && match[1]) links.set(relation, match[1]);
    }
  }
  return links;
}

function nonnegativeInteger(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : undefined;
}

function linkPage(link: string | undefined, collection?: URL): number | undefined {
  if (!link) return undefined;
  try {
    const url = new URL(link, collection ?? 'https://pagination.invalid/');
    const resourcePath = (path: string) => path.replace(/\.(json|xml)$/, '');
    if (collection && (url.origin !== collection.origin || resourcePath(url.pathname) !== resourcePath(collection.pathname))) {
      return undefined;
    }
    return nonnegativeInteger(url.searchParams.get('page')) || undefined;
  } catch {
    return undefined;
  }
}

function pageEvidence(headers: Headers, page: number, collection?: URL) {
  const count = nonnegativeInteger(headers.get('x-total-count'));
  const alternateCount = nonnegativeInteger(headers.get('x-total'));
  const size = nonnegativeInteger(headers.get('x-per-page')) || undefined;
  const pages = nonnegativeInteger(headers.get('x-total-pages'));
  const links = parseLinkHeader(headers.get('link'));
  const next = linkPage(links.get('next'), collection);
  const last = linkPage(links.get('last'), collection);
  const prev = linkPage(links.get('prev'), collection);
  const conflict = (count !== undefined && alternateCount !== undefined && count !== alternateCount) ||
    (pages !== undefined && last !== undefined && pages !== last) ||
    (headers.has('x-total-count') && count === undefined) || (headers.has('x-total') && alternateCount === undefined) ||
    (headers.has('x-per-page') && size === undefined) || (headers.has('x-total-pages') && pages === undefined) ||
    (links.has('last') && last === undefined) || (links.has('next') && (next === undefined || next <= page)) ||
    (links.has('prev') && prev !== page - 1);
  return {
    total: count ?? alternateCount, size, lastPage: pages ?? last,
    next: next !== undefined && next > page ? next : undefined,
    terminal: !links.has('next') && prev === page - 1,
    conflict,
  };
}

export function extractPagination(
  responseHeaders: Headers,
  page: number,
  perPage: number,
  bodyLength: number,
  collection?: URL,
): PaginationMeta & { lastPage?: number } {
  const { total, size, lastPage, next, terminal } = pageEvidence(responseHeaders, page, collection);
  const effectiveSize = size ?? perPage;

  const has_more = next !== undefined || (lastPage !== undefined ? page < lastPage
    : total !== undefined ? page * effectiveSize < total
    : !terminal && bodyLength >= effectiveSize);

  return {
    page, per_page: effectiveSize, total, has_more, lastPage,
    next_page: has_more ? next ?? page + 1 : undefined,
  };
}

interface PageResponse {
  pagination: PaginationMeta;
  headers: Headers;
  lastPage?: number;
  collection?: URL;
}

/** One instance per sequential collection, including each independent date stream. */
export class PageWalk {
  private readonly seen = new Set<number>();
  private expectedPage: number | undefined;
  private promisedPage?: number;
  private lastPage?: number;
  private total?: number;
  private size?: number;
  private largestPage = 0;
  private incomplete = false;

  constructor(private readonly startPage = 1, private readonly expectedCount: { min?: number; max?: number; total?: number } = {}) {
    this.expectedPage = startPage;
    this.total = expectedCount.total;
  }

  /** Supply one entry per wire row, with null for unreadable identities. */
  observe<T extends { id: number }>(page: number, response: PageResponse, rows: readonly (T | null | undefined)[]) {
    const { pagination, headers, collection } = response;
    const evidence = pageEvidence(headers, page, collection);
    const total = evidence.total ?? pagination.total;
    const last = evidence.lastPage ?? response.lastPage;
    this.largestPage = Math.max(this.largestPage, rows.length);
    let conflict = evidence.conflict || page !== this.expectedPage || page !== pagination.page ||
      (this.total !== undefined && total !== undefined && this.total !== total) ||
      (this.lastPage !== undefined && last !== undefined && this.lastPage !== last) ||
      (this.size !== undefined && evidence.size !== undefined && this.size !== evidence.size);
    this.total ??= total;
    this.lastPage ??= last;
    this.size ??= evidence.size;

    const size = this.size ?? pagination.per_page;
    const countLast = this.total === undefined ? undefined : Math.ceil(this.total / size);
    const lastPage = this.lastPage ?? countLast;
    const hasMore = evidence.next !== undefined || (lastPage !== undefined ? page < lastPage
      : !evidence.terminal && (pagination.has_more || (this.size !== undefined && rows.length >= size)));
    const next = hasMore ? evidence.next ?? (lastPage === undefined ? pagination.next_page : undefined) ?? page + 1 : undefined;
    const expectedRows = this.size !== undefined && this.total !== undefined
      ? Math.max(0, Math.min(size, this.total - (page - 1) * size)) : undefined;
    conflict ||= this.largestPage > size || (next !== undefined && next !== page + 1) ||
      (lastPage !== undefined && next !== undefined && next > lastPage) || (evidence.terminal && hasMore) ||
      (this.size !== undefined && this.lastPage !== undefined && countLast !== undefined &&
        this.lastPage !== countLast && !(countLast === 0 && this.lastPage === 1)) ||
      (this.lastPage !== undefined && this.total !== undefined &&
        (this.total > this.lastPage * size || this.lastPage > Math.max(1, this.total))) ||
      (this.lastPage !== undefined && page > this.lastPage && rows.length > 0) ||
      (rows.length === 0 && (hasMore || page === this.promisedPage || (page > 1 && lastPage !== undefined && page <= lastPage))) ||
      (expectedRows !== undefined && rows.length !== expectedRows) ||
      (this.size !== undefined && hasMore && rows.length < size);

    const items: T[] = [];
    for (const row of rows) {
      if (!row || !positiveId(row.id) || this.seen.has(row.id)) this.incomplete = true;
      else {
        this.seen.add(row.id);
        items.push(row);
      }
    }
    const distinct = this.seen.size;
    const fromBeginning = this.startPage === 1;
    const { min = 0, max = Infinity } = this.expectedCount;
    this.incomplete ||= conflict || (this.total !== undefined && (this.total < min || this.total > max || distinct > this.total ||
      (hasMore && distinct >= this.total) || (fromBeginning && !hasMore && distinct !== this.total))) ||
      distinct > max || (fromBeginning && !hasMore && distinct < min);
    this.expectedPage = conflict || items.length === 0 ? undefined : next;
    this.promisedPage = evidence.next;

    return {
      items, distinct, incomplete: this.incomplete, complete: fromBeginning && !hasMore && !this.incomplete,
      nextPage: this.expectedPage, lastPage: this.lastPage, advertisedTotal: this.total,
      pagination: {
        page, per_page: size, total: this.incomplete ? undefined : this.total, has_more: hasMore, next_page: next,
      } satisfies PaginationMeta,
    };
  }
}

/** Pagination for an identity lookup that definitively found no matching record. */
export function emptyPagination(page: number, per_page: number) {
  return withTotalScope({ page, per_page, total: 0, has_more: false }, false, true, 0, true);
}
