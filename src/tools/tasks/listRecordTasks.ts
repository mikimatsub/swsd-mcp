import { PaginationOutput } from '../../schemas/output.js';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ListRecordTasksInput } from '../../schemas/recordCommentsTasks.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { fetchAndMap } from '../../swsd/list-helper.js';
import { toListedTask } from '../../swsd/mappers/task.js';
import type { ToolContext } from '../../config/toolRegistry.js';
import { TaskCompletionTimestamp, TaskOutput } from '../../schemas/task.js';

const Output = z.object({
  tasks: z.array(TaskOutput),
  count: z.number().int(),
  pagination: PaginationOutput,
  record_type: ListRecordTasksInput.shape.record_type,
  record_id: z.number().int(),
});

export function registerListRecordTasks(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_record_tasks',
    {
      description:
        'List sub-tasks on a SWSD problem, change, or release. Returns id, name, description, state, ' +
        'completed boolean, position, assignee, due_at, created_at, updated_at. ' +
        'Use swsd_create_record_task to add a sub-task.',
      inputSchema: ListRecordTasksInput,
      outputSchema: z.union([Output, Output.extend({ tasks: z.array(TaskOutput.extend({ completed_at: TaskCompletionTimestamp })) })]),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async ({ record_type, record_id, page, per_page, include_completed_at }) => {
      try {
        const { items: tasks, pagination } = await fetchAndMap(
          ctx.client,
          `/${record_type}/${String(record_id)}/tasks.json`,
          raw => toListedTask(raw, include_completed_at),
          { page, per_page },
        );
        return structuredResult(
          { tasks, count: tasks.length, pagination, record_type, record_id },
          `Returned ${String(tasks.length)} task${tasks.length === 1 ? '' : 's'} on ${record_type} record ${String(record_id)}.`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
