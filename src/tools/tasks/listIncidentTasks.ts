import { PaginationOutput } from '../../schemas/output.js';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ListIncidentTasksInput, TaskCompletionTimestamp, TaskOutput } from '../../schemas/task.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { readIncidentTaskPage } from '../../swsd/incidentTasks.js';
import { PageWalk } from '../../swsd/pagination.js';
import { toListedTask } from '../../swsd/mappers/task.js';
import { resolveIncidentRef } from '../../utils/idResolver.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const Output = z.object({
  tasks: z.array(TaskOutput),
  count: z.number().int(),
  pagination: PaginationOutput,
  incident_id: z.number().int(),
});

export function registerListIncidentTasks(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_incident_tasks',
    {
      description:
        'List sub-tasks on a SWSD incident. Returns id, name, description, state ' +
        '("New" / "In Progress" / "Completed"), completed boolean, position, assignee, ' +
        'due_at, created_at, updated_at. Use swsd_create_incident_task to add a sub-task ' +
        'and swsd_update_task_state to mark one complete. Sub-tasks also appear inline in ' +
        '`swsd_get_incident detail_level: "long"`.',
      inputSchema: ListIncidentTasksInput,
      outputSchema: z.union([Output, Output.extend({ tasks: z.array(TaskOutput.extend({ completed_at: TaskCompletionTimestamp })) })]),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async ({ incident_id, page = 1, per_page = 25, include_completed_at }) => {
      try {
        const { id: resolvedIncidentId } = await resolveIncidentRef(incident_id, ctx.client);
        const observed = await readIncidentTaskPage(ctx.client, resolvedIncidentId, page, per_page, new PageWalk(page));
        const tasks = observed.items.map(raw => toListedTask(raw, include_completed_at)).filter(task => task !== null);
        const { pagination } = observed;
        if (observed.complete && pagination.total === undefined) pagination.total = tasks.length;
        return structuredResult(
          { tasks, count: tasks.length, pagination, incident_id: resolvedIncidentId },
          `Returned ${String(tasks.length)} task${tasks.length === 1 ? '' : 's'} on incident ${String(resolvedIncidentId)}.` +
            (pagination.page_limit_reached ? ' More tasks may exist beyond the page limit.' : ''),
          pagination.page_limit_reached ? { 'swsd/incomplete': true } : undefined,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
