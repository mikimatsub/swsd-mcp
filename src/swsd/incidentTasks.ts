import type { SwsdClient } from './client.js';
import { SwsdDecodeError, SwsdHttpError } from './errors.js';
import { observeBodyPage, requireListArray } from './list-helper.js';
import { PageWalk, PaginationIntegrityError } from './pagination.js';
import { record, unwrapRecord, wireId } from './recordShape.js';

type TaskParent = 'incidents' | 'problems' | 'changes' | 'releases';

export function nestedTaskPath(parent: TaskParent, parentId: number, taskId?: number) {
  const collection = `/${parent}/${parentId}/tasks`;
  return taskId === undefined ? `${collection}.json` : `${collection}/${taskId}.json`;
}

export function incidentTaskPath(incidentId: number, taskId?: number) {
  return nestedTaskPath('incidents', incidentId, taskId);
}

export async function readIncidentTaskPage(client: SwsdClient, incidentId: number, page: number, perPage: number, walk: PageWalk) {
  const response = await client.get(incidentTaskPath(incidentId), { page, per_page: perPage }, 'tasks', { pagination: 'body' });
  const { body, headers } = response;
  const rows = requireListArray(record(body)?.tasks ?? body).map(value => {
    const raw = unwrapRecord(value, 'task');
    const id = wireId(raw?.id);
    return id === undefined ? null : { ...raw, id };
  });
  // A nonempty task page with the captured zero bounds needs body paging.
  // A later empty tail can repeat the same first-page sentinel.
  if ((rows.length > 0 || page > 1) && headers.get('x-total-count') === '0' && headers.get('x-total-pages') === '0' &&
    (!headers.has('x-total') || headers.get('x-total') === '0')) {
    return observeBodyPage(walk, page, perPage, rows);
  }
  const observed = walk.observe(page, response, rows);
  if (observed.incomplete) throw new PaginationIntegrityError();
  return observed;
}

export async function findIncidentTask(client: SwsdClient, incidentId: number, taskId: number, fallbackOnReadError = false) {
  try {
    const { body } = await client.get(incidentTaskPath(incidentId, taskId), undefined, undefined, { detail: true });
    const raw = unwrapRecord(body, 'task');
    if (wireId(raw?.id) === taskId) return { item: raw, exhausted: false };
  } catch (error) {
    const unsupportedDetail = error instanceof SwsdHttpError && [404, 405, 501].includes(error.status);
    if (!fallbackOnReadError && !unsupportedDetail && !(error instanceof SwsdDecodeError)) throw error;
  }
  return findIncidentTaskInList(client, incidentId, taskId);
}

export async function findIncidentTaskInList(client: SwsdClient, incidentId: number, taskId: number) {
  const walk = new PageWalk();
  for (let page = 1; page <= 20; page++) {
    const observed = await readIncidentTaskPage(client, incidentId, page, 100, walk);
    const found = observed.items.find(task => task.id === taskId);
    if (found || observed.nextPage === undefined) return { item: found, exhausted: observed.complete };
  }
  return { exhausted: false };
}
