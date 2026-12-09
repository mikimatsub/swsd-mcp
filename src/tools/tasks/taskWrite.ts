import type { SwsdClient, SwsdMutationResult } from '../../swsd/client.js';
import { findIncidentTask, findIncidentTaskInList, nestedTaskPath } from '../../swsd/incidentTasks.js';
import { findListItem } from '../../swsd/list-helper.js';
import { taskCompletion, toTask } from '../../swsd/mappers/task.js';
import { record, unwrapRecord, wireId } from '../../swsd/recordShape.js';
import { unresolvedWrite, unverifiedWrite, verifiedWriteResult, verifyWrite } from '../shared/writeResult.js';

export async function taskReadBack(client: SwsdClient, parentId: number, taskId: number,
  parent: Parameters<typeof nestedTaskPath>[0] = 'incidents', listOnly = false) {
  try {
    if (parent === 'incidents') {
      const found = listOnly ? await findIncidentTaskInList(client, parentId, taskId)
        : await findIncidentTask(client, parentId, taskId, true);
      return found.item;
    }
    const found = await findListItem(client, nestedTaskPath(parent, parentId), 'tasks', 'task', taskId, value => {
      const raw = record(value);
      const id = wireId(raw?.id);
      return id === undefined ? null : { ...raw, id };
    }, { collectionEnvelope: true });
    return found.item;
  } catch {
    return undefined;
  }
}

export function verifyTaskWrite(client: SwsdClient, response: SwsdMutationResult<unknown>,
  parent: Parameters<typeof nestedTaskPath>[0], parentId: number, taskId: number, fields: Record<string, unknown>) {
  return verifyWrite(response, 'task', taskId, fields,
    () => taskReadBack(client, parentId, taskId, parent, fields.due_at !== undefined), {
      // Captured task writes can store a deadline exactly 12 hours later.
      readBackDate: { field: 'due_at', acceptedShiftMs: 12 * 60 * 60 * 1_000 },
      stored: (raw, field) => field === 'is_complete' ? taskCompletion(raw) : raw[field],
    });
}

export function storedTaskDueMismatch(evidence: Awaited<ReturnType<typeof verifyTaskWrite>>) {
  if (!evidence?.storedMismatches.includes('due_at')) return undefined;
  const task = toTask(evidence.raw);
  return task ? { task: { ...task, ...(evidence.raw.due_at === null && { due_at: null }) } } : undefined;
}

export async function createdTaskResult(client: SwsdClient, response: SwsdMutationResult<unknown>,
  parent: Parameters<typeof nestedTaskPath>[0], parentId: number, fields: Record<string, unknown>) {
  const ids = parent === 'incidents' ? { incident_id: parentId } : { record_type: parent, record_id: parentId };
  const receipt = unwrapRecord(response.body, 'task');
  const created = toTask(receipt);
  if (!created) return unresolvedWrite(response, 'created-task', 'Task creation accepted', ids);
  const evidence = await verifyTaskWrite(client, response, parent, parentId, created.id, fields);
  const identity = { ...ids, task_id: created.id };
  const unverified = unverifiedWrite(response, 'task', { ...identity, ...storedTaskDueMismatch(evidence) }, evidence, 'creation',
    { id: created.id, number: wireId(receipt?.number) });
  if (unverified) return unverified;
  const task = toTask(evidence!.raw)!;
  const label = parent === 'incidents' ? 'incident' : `${parent} record`;
  const acknowledgement = evidence?.unverifiedDate && { ...identity, ...evidence.identity, created: true, status: response.status };
  return verifiedWriteResult({ task, ...acknowledgement }, `Created task ${task.id} on ${label} ${parentId}: ${task.name}`, evidence);
}
