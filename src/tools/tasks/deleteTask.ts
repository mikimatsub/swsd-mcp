import type { McpServer } from '@modelcontextprotocol/server';
import type { ToolContext } from '../../config/toolRegistry.js';
import { taskCompletion, toTask } from '../../swsd/mappers/task.js';
import { record } from '../../swsd/recordShape.js';
import { readIncidentTaskDetail } from '../../swsd/incidentTasks.js';
import { registerSafeSubresourceDelete } from '../shared/safeDelete.js';

export function registerDeleteTask(server: McpServer, ctx: ToolContext): void {
  registerSafeSubresourceDelete(server, ctx, {
    kind: 'task',
    toolName: 'swsd_delete_task',
    collection: 'tasks',
    idField: 'task_id',
    envelopeKey: 'task',
    read: readIncidentTaskDetail,
    summarize: (value) => {
      const raw = record(value);
      const task = toTask(raw);
      if (!raw || !task) return null;
      return { id: task.id, name: task.name, is_complete: taskCompletion(raw) ?? null };
    },
  });
}
