import type { McpServer } from '@modelcontextprotocol/server';
import { UpdateTaskInput } from '../../schemas/task.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { buildTaskWritePayload, taskCompletion, toTask } from '../../swsd/mappers/task.js';
import { incidentTaskPath } from '../../swsd/incidentTasks.js';
import { resolveIncidentRef } from '../../utils/idResolver.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { unverifiedWrite, verifiedWriteResult, verifyWrite } from '../shared/writeResult.js';
import { taskReadBack } from './taskWrite.js';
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
        const verify = await verifyWrite(response, 'task', task_id, payload.task,
          () => taskReadBack(ctx.client, resolvedIncidentId, task_id), {
            readBack: due_at !== undefined,
            warnOnDateTimeShift: 'due_at',
            stored: (raw, field) => {
              if (field === 'is_complete') return taskCompletion(raw);
              return raw[field];
            },
          });
        const ids = { task_id, incident_id: resolvedIncidentId };
        const unverified = unverifiedWrite(response, 'Task', ids, verify);
        if (unverified) return unverified;
        const task = toTask(verify!.raw)!;
        return verifiedWriteResult(
          { task: { ...task, is_complete: task.completed }, changed_fields: changed },
          `Updated task ${task_id} on incident ${resolvedIncidentId} (${changed.join(', ')}).`,
          verify,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
