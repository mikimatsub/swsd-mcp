import type { SwsdClient, SwsdMutationResult } from '../../swsd/client.js';
import { findIncidentTask, nestedTaskPath } from '../../swsd/incidentTasks.js';
import { findListItem } from '../../swsd/list-helper.js';
import { toTask } from '../../swsd/mappers/task.js';
import { record, unwrapRecord, wireId } from '../../swsd/recordShape.js';
import { unresolvedWrite, unverifiedWrite, verifiedWriteResult, verifyWrite } from '../shared/writeResult.js';

export async function taskReadBack(client: SwsdClient, parentId: number, taskId: number,
  parent: Parameters<typeof nestedTaskPath>[0] = 'incidents') {
  try {
    if (parent === 'incidents') return (await findIncidentTask(client, parentId, taskId, true)).item;
    const found = await findListItem(client, nestedTaskPath(parent, parentId), 'tasks', 'task', taskId, value => {
      const raw = record(value);
      const id = wireId(raw?.id);
      return id === undefined ? null : { ...raw, id };
    });
    return found.item;
  } catch {
    return undefined;
  }
}

export async function createdTaskResult(client: SwsdClient, response: SwsdMutationResult<unknown>,
  parent: Parameters<typeof nestedTaskPath>[0], parentId: number, fields: Record<string, unknown>) {
  const ids = parent === 'incidents' ? { incident_id: parentId } : { record_type: parent, record_id: parentId };
  const receipt = unwrapRecord(response.body, 'task');
  const created = toTask(receipt);
  if (!created) return unresolvedWrite(response, 'created-task', 'Task creation accepted', ids);
  const mayEchoDue = fields.due_at !== undefined && (parent === 'incidents' || (!created.state && created.due_at === fields.due_at));
  const evidence = await verifyWrite(response, 'task', created.id, fields,
    () => taskReadBack(client, parentId, created.id, parent), { readBack: mayEchoDue, warnOnDateTimeShift: 'due_at' });
  const identity = { ...ids, task_id: created.id };
  const unverified = unverifiedWrite(response, 'task', identity, evidence, 'creation',
    { id: created.id, number: wireId(receipt?.number) });
  if (unverified) return unverified;
  const task = toTask(evidence!.raw)!;
  const label = parent === 'incidents' ? 'incident' : `${parent} record`;
  return verifiedWriteResult({ task }, `Created task ${task.id} on ${label} ${parentId}: ${task.name}`, evidence);
}
