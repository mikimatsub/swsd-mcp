import type { SwsdClient, SwsdMutationResult } from '../../swsd/client.js';
import { findIncidentTask, nestedTaskPath } from '../../swsd/incidentTasks.js';
import { findListItem } from '../../swsd/list-helper.js';
import { toTask } from '../../swsd/mappers/task.js';
import { record, unwrapRecord, wireId } from '../../swsd/recordShape.js';
import { compareIncidentTimestamps, parseIncidentTimestamp } from '../../utils/incidentTimestamp.js';
import { structuredResult } from '../../mcp/output.js';
import { acknowledgedWrite, unresolvedWrite } from '../shared/writeResult.js';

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
  parent: Parameters<typeof nestedTaskPath>[0], parentId: number, dueAt: string | undefined) {
  const ids = parent === 'incidents' ? { incident_id: parentId } : { record_type: parent, record_id: parentId };
  const created = toTask(unwrapRecord(response.body, 'task'));
  if (!created) return unresolvedWrite(response, 'created-task', 'Task creation accepted', ids);
  const task = dueAt === undefined ? created : toTask(await taskReadBack(client, parentId, created.id, parent));
  if (!task || (dueAt !== undefined && !parseIncidentTimestamp(task.due_at))) {
    return acknowledgedWrite(response.status, 'Task creation accepted', { ...ids, task_id: created.id });
  }
  const warning = taskDueWarning(dueAt, task.due_at);
  const label = parent === 'incidents' ? 'incident' : `${parent} record`;
  const summary = `Created task ${task.id} on ${label} ${parentId}: ${task.name || '(no name)'}`;
  return structuredResult({ task, ...(warning && { warning }) }, warning ? `${summary}. ${warning}` : summary);
}

export function taskDueWarning(requested: string | undefined, stored: string | undefined) {
  if (requested === undefined) return undefined;
  const recommendation = 'Use a date-only value (YYYY-MM-DD) to reliably set the calendar day.';
  if (stored === undefined) return `Could not verify the stored due_at in SWSD. ${recommendation}`;
  const storedTime = parseIncidentTimestamp(stored);
  if (requested.length === 10) {
    if (storedTime && stored.slice(0, 10) === requested) return undefined;
  } else {
    const requestedTime = parseIncidentTimestamp(requested);
    if (requestedTime && storedTime && compareIncidentTimestamps(requestedTime, storedTime) === 0) return undefined;
  }
  return `SWSD stored due_at as ${stored}. The requested value was ${requested}. ${recommendation}`;
}
