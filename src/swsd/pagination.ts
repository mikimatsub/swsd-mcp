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

export function extractPagination(
  responseHeaders: Headers,
  page: number,
  perPage: number,
  bodyLength: number,
  collection?: URL,
): PaginationMeta & { lastPage?: number } {
  const total = nonnegativeInteger(responseHeaders.get('x-total-count')) ??
    nonnegativeInteger(responseHeaders.get('x-total'));
  const effectiveSize = nonnegativeInteger(responseHeaders.get('x-per-page')) || perPage;
  const links = parseLinkHeader(responseHeaders.get('link'));
  const next = linkPage(links.get('next'), collection);
  const last = linkPage(links.get('last'), collection);
  const pageCount = nonnegativeInteger(responseHeaders.get('x-total-pages')) ?? last;
  const nextLink = next !== undefined && next > page ? next : undefined;
  const terminalLink = !links.has('next') && linkPage(links.get('prev'), collection) === page - 1;

  const has_more = nextLink !== undefined || (pageCount !== undefined ? page < pageCount
    : total !== undefined ? page * effectiveSize < total
    : !terminalLink && bodyLength >= effectiveSize);

  return {
    page, per_page: effectiveSize, total, has_more, lastPage: pageCount,
    next_page: has_more ? nextLink ?? page + 1 : undefined,
  };
}

/** Preserve explicitly advertised bounds when later responses omit headers. */
export function observePageBounds(
  previous: { total?: number; lastPage?: number },
  { pagination, headers, lastPage }: { pagination: PaginationMeta; headers: Headers; lastPage?: number },
  scanned?: number,
) {
  const total = previous.total ?? pagination.total;
  const last = previous.lastPage ?? lastPage;
  const linkedNext = parseLinkHeader(headers?.get('link')).has('next');
  const conflict = (pagination.total !== undefined && pagination.total !== total) ||
    (lastPage !== undefined && lastPage !== last) ||
    (pagination.total !== undefined && scanned !== undefined && !pagination.has_more && scanned < pagination.total) ||
    (linkedNext && (!pagination.has_more || (last !== undefined && (pagination.next_page ?? pagination.page + 1) > last)));
  const more = last !== undefined ? pagination.page < last
    : !linkedNext && total !== undefined && scanned !== undefined ? scanned < total
      : pagination.has_more;
  return { total, lastPage: last, conflict, more };
}

/** Pagination for an identity lookup that definitively found no matching record. */
export function emptyPagination(page: number, per_page: number) {
  return withTotalScope({ page, per_page, total: 0, has_more: false }, false, true, 0, true);
}
