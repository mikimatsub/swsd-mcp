import type { McpServer } from '@modelcontextprotocol/server';
import { UpdateTaskStateInput } from '../../schemas/task.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { buildTaskWritePayload, completionTimestamp, taskCompletion, toTask } from '../../swsd/mappers/task.js';
import { incidentTaskPath } from '../../swsd/incidentTasks.js';
import { resolveIncidentRef } from '../../utils/idResolver.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { taskReadBack } from './taskWrite.js';
import { unverifiedUpdate, verifyUpdate } from '../shared/writeResult.js';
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
        const response = await ctx.client.put(path, payload);
        const verify = await verifyUpdate(response, 'task', task_id, { completion: completed },
          () => taskReadBack(ctx.client, resolvedIncidentId, task_id), {
            stored: raw => {
              const timestamp = completionTimestamp(raw);
              if (timestamp !== undefined && (timestamp !== null) !== completed) return !completed;
              return taskCompletion(raw);
            },
          });
        const unverified = unverifiedUpdate(response, 'Task', { incident_id: resolvedIncidentId, task_id }, verify);
        if (unverified) return unverified;
        return structuredResult(
          { task: toTask(verify!.raw) },
          `Task ${String(task_id)} on incident ${String(resolvedIncidentId)} is ${state}.`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
