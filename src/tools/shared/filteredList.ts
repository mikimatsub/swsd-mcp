import type { SwsdClient } from '../../swsd/client.js';
import { requireListArray } from '../../swsd/list-helper.js';
import { hasUnscannedCandidates, PageWalk, withTotalScope } from '../../swsd/pagination.js';
import { unwrapRecord, wireId } from '../../swsd/recordShape.js';
import { InputError } from '../../utils/idResolver.js';
import { descriptionText, hasDescriptionText } from '../../utils/incidentText.js';

export function foldLabel(value: string): string {
  return value.trim().toLowerCase();
}

export function matchesRecordText(row: Record<string, unknown>, query: string): boolean {
  const text = foldLabel(query);
  if (typeof row.name === 'string' && foldLabel(row.name).includes(text)) return true;
  for (const description of descriptionText(row)) {
    if (foldLabel(description).includes(text)) return true;
  }
  return false;
}

export function hasRecordSearchFields(row: Record<string, unknown>): boolean {
  return typeof row.name === 'string' && hasDescriptionText(row);
}

export function verifyRecordText(row: Record<string, unknown>, query: string): boolean {
  if (matchesRecordText(row, query)) return true;
  if (!hasRecordSearchFields(row)) throw new InputError('SWSD omitted a readable title or description needed to verify the search.');
  return false;
}

export async function readFilteredPage<T>(
  client: SwsdClient,
  resource: { path: string; key: string; map: (row: unknown) => T | null },
  input: { page: number; per_page: number },
  match?: (row: Record<string, unknown>, id: number) => Promise<boolean> | boolean,
) {
  const response = await client.get(resource.path, { page: input.page, per_page: input.per_page });
  const rows = requireListArray(response.body);
  const observed = new PageWalk(input.page).observe(input.page, response, rows.map(value => {
    const raw = unwrapRecord(value, resource.key);
    const id = wireId(raw?.id);
    return raw && id ? { id, raw: { ...raw } } : null;
  }));
  if (observed.incomplete) throw new InputError('SWSD returned an inconsistent page or unreadable records. Retry the request.');
  const items: T[] = [];
  for (const { raw, id } of observed.items) {
    if (match && !await match(raw, id)) continue;
    const item = resource.map(raw);
    if (!item) throw new InputError('SWSD returned an unreadable record. Retry the request.');
    items.push(item);
  }
  const pagination = withTotalScope(observed.pagination, Boolean(match), false, items.length, observed.complete);
  const coverage = ` Examined ${rows.length} candidates. Matched total: ${pagination.matched_total ?? 'unknown'}.` +
    (hasUnscannedCandidates(pagination) ? ' More candidate pages remain.' : '');
  return { items, pagination, coverage };
}
