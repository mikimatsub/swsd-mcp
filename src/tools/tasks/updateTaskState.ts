import type { McpServer } from '@modelcontextprotocol/server';
import { UpdateTaskStateInput } from '../../schemas/task.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { buildTaskWritePayload, completionTimestamp, taskCompletion, toTask } from '../../swsd/mappers/task.js';
import { incidentTaskPath } from '../../swsd/incidentTasks.js';
import { resolveIncidentRef } from '../../utils/idResolver.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { taskReadBack } from './taskWrite.js';
import type { ToolContext } from '../../config/toolRegistry.js';

export function registerUpdateTaskState(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_update_task_state',
    {
      description:
        'Mark a SWSD incident sub-task as complete or incomplete. Pass `completed: true` to complete the task ' +
        'or `completed: false` to reopen it. The tool reads the task back to verify completion. ' +
        'WRITE — idempotent: re-applying the same value is a no-op on SWSD.',
      inputSchema: UpdateTaskStateInput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: true },
    },
    async ({ incident_id, task_id, completed }) => {
      try {
        const { id: resolvedIncidentId } = await resolveIncidentRef(incident_id, ctx.client);
        const state = completed ? 'complete' : 'incomplete';
        const payload = buildTaskWritePayload({ is_complete: completed });
        const path = incidentTaskPath(resolvedIncidentId, task_id);
        const gated = checkWriteMode(ctx, {
          method: 'PUT',
          path,
          body: payload,
          action: `set task ${String(task_id)} on incident ${String(resolvedIncidentId)} to ${state}`,
        });
        if (gated) return gated;
        await ctx.client.put(path, payload);
        const raw = await taskReadBack(ctx.client, resolvedIncidentId, task_id);
        const task = toTask(raw);
        const timestamp = raw && completionTimestamp(raw);
        const verified = timestamp === undefined ? raw && taskCompletion(raw) : timestamp !== null;
        if (!task || verified === undefined) return toolError('SWSD acknowledged the task update, but completion could not be verified.');
        if (verified !== completed || task.completed !== completed) {
          return toolError('SWSD acknowledged the task update, but the stored completion did not match the request.');
        }
        return structuredResult(
          { task },
          `Task ${String(task_id)} on incident ${String(resolvedIncidentId)} is ${state}.`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
