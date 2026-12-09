import type { SwsdClient, SwsdMutationResult } from '../../swsd/client.js';
import { findIncidentTask, nestedTaskPath } from '../../swsd/incidentTasks.js';
import { findListItem } from '../../swsd/list-helper.js';
import { toTask } from '../../swsd/mappers/task.js';
import { record, unwrapRecord, wireId } from '../../swsd/recordShape.js';
import { acknowledgedWrite, unresolvedWrite, unverifiedWrite, verifiedWriteResult, verifyWrite } from '../shared/writeResult.js';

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
  parent: Parameters<typeof nestedTaskPath>[0], parentId: number, dueAt?: string, assigneeEmail?: string) {
  const ids = parent === 'incidents' ? { incident_id: parentId } : { record_type: parent, record_id: parentId };
  const receipt = unwrapRecord(response.body, 'task');
  const created = toTask(receipt);
  if (!created) return unresolvedWrite(response, 'created-task', 'Task creation accepted', ids);
  const isUsable = (task: NonNullable<ReturnType<typeof toTask>>) =>
    Boolean(task.name.trim()) && (assigneeEmail === undefined || Boolean(task.assignee));
  const mayEchoDue = dueAt !== undefined && (parent === 'incidents' || (!created.state && created.due_at === dueAt));
  const evidence = await verifyWrite(response, 'task', created.id, dueAt === undefined ? {} : { due_at: dueAt },
    () => taskReadBack(client, parentId, created.id, parent), { readBack: !isUsable(created) || mayEchoDue });
  const identity = { ...ids, task_id: created.id };
  const unverified = unverifiedWrite(response, 'task', identity, evidence, 'creation',
    { id: created.id, number: wireId(receipt?.number) });
  if (unverified) return unverified;
  const task = toTask(evidence?.raw);
  if (!task || !isUsable(task)) {
    return acknowledgedWrite(response.status, `SWSD created task ${created.id} on ${parent} record ${parentId}`, identity);
  }
  const label = parent === 'incidents' ? 'incident' : `${parent} record`;
  return verifiedWriteResult({ task }, `Created task ${task.id} on ${label} ${parentId}: ${task.name}`, evidence);
}
