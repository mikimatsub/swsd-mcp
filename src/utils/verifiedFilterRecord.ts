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
  if (resource.key === 'incident') {
    if (Object.hasOwn(detail, 'subcategory') || Object.hasOwn(detail, 'sub_category')) {
      delete row.subcategory;
      delete row.sub_category;
    }
    // A detail that updates SLA evidence may leave its companion field unreadable.
    if (Object.hasOwn(detail, 'due_at') || Object.hasOwn(detail, 'sla_violations')) {
      delete row.due_at;
      delete row.sla_violations;
    }
  }
  Object.assign(row, detail);
}
