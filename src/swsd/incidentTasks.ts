import type { SwsdClient } from './client.js';
import { SwsdDecodeError, SwsdHttpError } from './errors.js';
import { observeBodyPage, requireListArray } from './list-helper.js';
import { PageWalk } from './pagination.js';
import { record, unwrapRecord, wireId } from './recordShape.js';

export function incidentTaskPath(incidentId: number, taskId?: number) {
  const collection = `/incidents/${incidentId}/tasks`;
  return taskId === undefined ? `${collection}.json` : `${collection}/${taskId}.json`;
}

export async function readIncidentTaskPage(client: SwsdClient, incidentId: number, page: number, perPage: number, walk: PageWalk) {
  const { body } = await client.get(incidentTaskPath(incidentId), { page, per_page: perPage }, 'tasks', { pagination: 'body' });
  const rows = requireListArray(record(body)?.tasks ?? body).map(value => {
    const raw = unwrapRecord(value, 'task');
    const id = wireId(raw?.id);
    return id === undefined ? null : { ...raw, id };
  });
  // The live task collection advertises count/pages zero even when it has rows.
  return observeBodyPage(walk, page, perPage, rows);
}

export async function readIncidentTaskDetail(client: SwsdClient, incidentId: number, taskId: number) {
  const { body } = await client.get(incidentTaskPath(incidentId, taskId), undefined, undefined, { detail: true });
  const raw = unwrapRecord(body, 'task');
  return wireId(raw?.id) === taskId ? raw : undefined;
}

export async function readIncidentTask(client: SwsdClient, incidentId: number, taskId: number) {
  try {
    const raw = await readIncidentTaskDetail(client, incidentId, taskId);
    if (raw) return raw;
  } catch (error) {
    const unsupportedDetail = error instanceof SwsdHttpError && [404, 405, 501].includes(error.status);
    if (!unsupportedDetail && !(error instanceof SwsdDecodeError)) throw error;
  }
  const walk = new PageWalk();
  for (let page = 1; page <= 20; page++) {
    const observed = await readIncidentTaskPage(client, incidentId, page, 100, walk);
    const found = observed.items.find(task => task.id === taskId);
    if (found || observed.nextPage === undefined) return found;
  }
  return undefined;
}
