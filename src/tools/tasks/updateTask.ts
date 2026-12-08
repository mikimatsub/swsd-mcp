import type { McpServer } from '@modelcontextprotocol/server';
import { UpdateTaskInput } from '../../schemas/task.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { buildTaskWritePayload, toTask } from '../../swsd/mappers/task.js';
import { incidentTaskPath } from '../../swsd/incidentTasks.js';
import { resolveIncidentRef } from '../../utils/idResolver.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { acknowledgedWrite, mutationRecord } from '../shared/writeResult.js';
import { taskDueWarning, taskReadBack } from './taskWrite.js';
import type { ToolContext } from '../../config/toolRegistry.js';

export function registerUpdateTask(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_update_task',
    {
      description:
        'Update a SWSD incident sub-task. Pass incident_id (internal id or incident number), task_id, ' +
        'and name, assignee_email, due_at (ISO date or datetime), and/or is_complete. Only provided fields are sent. ' +
        'Use a date-only due_at (YYYY-MM-DD) for reliable calendar dates. SWSD may shift times. ' +
        'WRITE — honors SWSD_WRITE_MODE and does not retry on transient failure.',
      inputSchema: UpdateTaskInput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: false },
    },
    async ({ incident_id, task_id, name, assignee_email, due_at, is_complete }) => {
      try {
        const payload = buildTaskWritePayload({ name, assignee_email, due_at, is_complete });
        const changed = Object.keys(payload.task);
        if (changed.length === 0) {
          return toolError('No fields to update — provide name, assignee_email, due_at, or is_complete.');
        }
        const { id: resolvedIncidentId } = await resolveIncidentRef(incident_id, ctx.client);
        const path = incidentTaskPath(resolvedIncidentId, task_id);
        const gated = checkWriteMode(ctx, {
          method: 'PUT',
          path,
          body: payload,
          action: `update task ${String(task_id)} on incident ${String(resolvedIncidentId)}`,
        });
        if (gated) return gated;
        const response = await ctx.client.put(path, payload);
        const projection = await mutationRecord(response, 'task', toTask);
        const returned = projection?.id === task_id ? projection : null;
        const readBack = due_at !== undefined || !returned
          ? toTask(await taskReadBack(ctx.client, resolvedIncidentId, task_id)) : null;
        const task = readBack ?? returned;
        const summary = `Updated task ${task_id} on incident ${resolvedIncidentId} (${changed.join(', ')}).`;
        if (!task) return acknowledgedWrite(response.status, `Task ${task_id} update accepted`,
          { task_id, incident_id: resolvedIncidentId, changed_fields: changed });
        const warning = taskDueWarning(due_at, readBack?.due_at);
        return structuredResult(
          { task: { ...task, is_complete: task.completed }, changed_fields: changed, ...(warning && { warning }) },
          warning ? `${summary} ${warning}` : summary,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
