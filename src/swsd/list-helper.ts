import type { SwsdClient } from './client.js';
import { bodyPagination, PageWalk, PaginationIntegrityError, type PaginationMeta } from './pagination.js';
import { SwsdDecodeError } from './errors.js';
import { record, unwrapRecord } from './recordShape.js';

export function requireListArray(body: unknown): unknown[] {
  if (!Array.isArray(body)) throw new SwsdDecodeError();
  return body;
}

/** For collections whose pagination headers cannot establish page boundaries. */
export function observeBodyPage<T extends { id: number }>(
  walk: PageWalk, page: number, perPage: number, rows: (T | null)[],
) {
  const result = walk.observe(page, {
    headers: new Headers(),
    pagination: bodyPagination(page, perPage, rows.length),
  }, rows);
  if (result.incomplete) throw new PaginationIntegrityError();
  return result;
}

/** Find an identity or verify its absence within a bounded collection scan. */
export async function findListItem<T extends { id: number }>(
  client: SwsdClient, path: string, collection: string, key: string, id: number, map: (value: unknown) => T | null,
  options?: { collectionEnvelope: true },
) {
  const walk = new PageWalk();
  for (let page = 1; page <= 20; page++) {
    const params = { page, per_page: 100 };
    const response = options?.collectionEnvelope ? await client.get(path, params, collection) : await client.get(path, params);
    const rows = record(response.body)?.[collection] ?? response.body;
    if (!Array.isArray(rows)) break;
    const observed = walk.observe(page, response, rows.map(row => map(unwrapRecord(row, key))));
    if (observed.incomplete) break;
    const item = observed.items.find(row => row.id === id);
    if (item || observed.complete) return { item, exhausted: observed.complete };
    if (observed.nextPage === undefined) break;
  }
  return { item: undefined, exhausted: false };
}

/**
 * Validate one distinct identity per wire row before exposing a list or its count.
 */
export async function fetchAndMap<T extends { id: number } | { uuid: string }>(
  client: SwsdClient,
  path: string,
  mapper: (raw: unknown) => T | null,
  params: Record<string, unknown>,
): Promise<{ items: T[]; pagination: PaginationMeta }> {
  const response = await client.get<unknown>(path, params);
  const page = typeof params.page === 'number' ? params.page : response.pagination.page;
  const observed = new PageWalk(page).observe(page, response, requireListArray(response.body).map(mapper));
  if (observed.incomplete) throw new PaginationIntegrityError();
  return { items: observed.items, pagination: observed.pagination };
}
