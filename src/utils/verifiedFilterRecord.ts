import type { SwsdClient } from '../swsd/client.js';
import { unwrapRecord, wireId } from '../swsd/recordShape.js';
import { InputError } from './idResolver.js';

export async function hydrateFilterRecord(
  client: SwsdClient, row: Record<string, unknown>, id: number,
  resource: { collection: string; key: string }, params?: Record<string, unknown>,
) {
  const { body } = await client.get(`/${resource.collection}/${id}.json`, params, undefined, { detail: true });
  const detail = unwrapRecord(body, resource.key);
  if (!detail || wireId(detail.id) !== id) throw new InputError(`Could not verify ${resource.key} filter fields by ID.`);
  // Both description fields represent one body. A newer projection replaces both.
  if (Object.hasOwn(detail, 'description') || Object.hasOwn(detail, 'description_no_html')) {
    delete row.description;
    delete row.description_no_html;
  }
  Object.assign(row, detail);
}
