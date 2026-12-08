import type { McpServer } from '@modelcontextprotocol/server';
import { CreateIncidentTaskInput } from '../../schemas/task.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { buildTaskWritePayload, toTask } from '../../swsd/mappers/task.js';
import { resolveIncidentRef } from '../../utils/idResolver.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { acknowledgedWrite, mutationRecord } from '../shared/writeResult.js';
import { taskDueWarning, taskReadBack } from './taskWrite.js';
import { incidentTaskPath } from '../../swsd/incidentTasks.js';
import type { ToolContext } from '../../config/toolRegistry.js';

export function registerCreateIncidentTask(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_create_incident_task',
    {
      description:
        'Create a new sub-task on a SWSD incident. Required: `incident_id`, `name`. ' +
        'Optional: `description` (plain text or HTML), `due_at` (ISO 8601), ' +
        '`assignee_email`. The created task is returned for follow-up calls. ' +
        'Use a date-only due_at (YYYY-MM-DD) for reliable calendar dates. SWSD may shift times. ' +
        'WRITE — does not retry on transient failure.',
      inputSchema: CreateIncidentTaskInput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: false },
    },
    async ({ incident_id, name, description, due_at, assignee_email }) => {
      try {
        const { id: resolvedIncidentId } = await resolveIncidentRef(incident_id, ctx.client);
        const payload = buildTaskWritePayload({
          name,
          description,
          due_at,
          assignee_email,
        });
        const path = incidentTaskPath(resolvedIncidentId);
        const gated = checkWriteMode(ctx, {
          method: 'POST',
          path,
          body: payload,
          action: `create task on incident ${String(resolvedIncidentId)}`,
        });
        if (gated) return gated;
        const response = await ctx.client.post(path, payload);
        const created = await mutationRecord(response, 'task', toTask);
        if (!created) return acknowledgedWrite(response.status, 'Task creation accepted', { incident_id: resolvedIncidentId });
        const readBack = due_at === undefined ? null : toTask(await taskReadBack(ctx.client, resolvedIncidentId, created.id));
        const task = readBack ?? created;
        const warning = taskDueWarning(due_at, readBack?.due_at);
        const summary = `Created task ${task.id} on incident ${resolvedIncidentId}: ${task.name || '(no name)'}`;
        return structuredResult(
          { task, ...(warning && { warning }) },
          warning ? `${summary}. ${warning}` : summary,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
