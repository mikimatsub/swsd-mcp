import type { SwsdClient } from './client.js';
import { PageWalk, PaginationIntegrityError, type PaginationMeta } from './pagination.js';
import { SwsdDecodeError } from './errors.js';

export function requireListArray(body: unknown): unknown[] {
  if (!Array.isArray(body)) throw new SwsdDecodeError();
  return body;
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
