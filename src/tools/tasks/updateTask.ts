import type { McpServer } from '@modelcontextprotocol/server';
import { UpdateTaskInput } from '../../schemas/task.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { buildTaskWritePayload, taskCompletion, toTask } from '../../swsd/mappers/task.js';
import { incidentTaskPath } from '../../swsd/incidentTasks.js';
import { resolveIncidentRef } from '../../utils/idResolver.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { acknowledgedWrite, unverifiedWrite, verifyWrite } from '../shared/writeResult.js';
import { parseIncidentTimestamp } from '../../utils/incidentTimestamp.js';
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
        // Report a shifted due date with the stored task and a warning. Other fields must match.
        const { due_at: requestedDue, ...verifiedPayload } = payload.task;
        const verify = await verifyWrite(response, 'task', task_id, verifiedPayload,
          () => taskReadBack(ctx.client, resolvedIncidentId, task_id), {
            readBack: requestedDue !== undefined,
            stored: (raw, field) => {
              if (field === 'is_complete') return taskCompletion(raw);
              return raw[field];
            },
          });
        const ids = { task_id, incident_id: resolvedIncidentId };
        const unverified = unverifiedWrite(response, 'Task', ids, verify);
        if (unverified) return unverified;
        const task = toTask(verify!.raw)!;
        if (due_at !== undefined && verify!.raw.due_at === null) {
          return toolError('SWSD acknowledged the Task update, but the stored due_at did not match the request.',
            'Check SWSD before repeating the operation.');
        }
        if (due_at !== undefined && !parseIncidentTimestamp(task.due_at)) {
          return acknowledgedWrite(response.status, 'Task update accepted', ids);
        }
        const warning = taskDueWarning(due_at, task.due_at);
        const verifiedFields = warning ? changed.filter(field => field !== 'due_at') : changed;
        const summary = warning && !verifiedFields.length
          ? `SWSD acknowledged the due date update for task ${task_id} on incident ${resolvedIncidentId}.`
          : `Updated task ${task_id} on incident ${resolvedIncidentId} (${verifiedFields.join(', ')}).`;
        return structuredResult(
          { task: { ...task, is_complete: task.completed }, changed_fields: verifiedFields, ...(warning && { warning }) },
          warning ? `${summary} ${warning}` : summary,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
