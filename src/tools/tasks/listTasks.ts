import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { PaginationParams } from '../../schemas/common.js';
import { EmailInput, MAX_FILTER_ITEMS, MAX_LABEL_CHARS } from '../../schemas/limits.js';
import { PaginationWithScopeOutput } from '../../schemas/output.js';
import { CandidateScanOutput } from '../../schemas/incidentOutput.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { requireListArray } from '../../swsd/list-helper.js';
import { toTask } from '../../swsd/mappers/task.js';
import { emptyPagination, hasUnscannedCandidates, PageWalk, withTotalScope } from '../../swsd/pagination.js';
import { record, wireId } from '../../swsd/recordShape.js';
import { InputError } from '../../utils/idResolver.js';
import { matchesPersonalGroup, resolvePersonalGroup } from '../../utils/personalGroupResolver.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const parentTypes = ['incident', 'problem', 'change', 'release'] as const;
const Input = PaginationParams.extend({
  assignee_email: EmailInput.describe('Email of the person whose assigned tasks to list.'),
  states: z.array(z.string().trim().min(1).max(MAX_LABEL_CHARS)).max(MAX_FILTER_ITEMS).optional()
    .describe('Task state labels to include, for example Assigned.'),
});
const ParentOutput = z.object({
  type: z.enum(parentTypes),
  id: z.number().int(),
  number: z.number().int().optional(),
  name: z.string().optional(),
});

function projectParent(value: unknown) {
  const parent = record(value);
  if (!parent) return null;
  const keys = parentTypes.filter(type => Object.hasOwn(parent, type));
  const type = keys[0];
  if (keys.length !== 1 || !type) return null;
  const detail = record(parent[type]);
  const id = wireId(detail?.id);
  if (!id) return null;
  return { type, id, number: wireId(detail?.number),
    name: typeof detail?.name === 'string' ? detail.name.slice(0, MAX_LABEL_CHARS) : undefined };
}

export function registerListTasks(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_tasks',
    {
      description: 'List tasks assigned to a specified person across SWSD tickets. Resolves their verified personal group and can filter by task states. Returns a compact parent record when SWSD supplies one.',
      inputSchema: Input,
      outputSchema: z.object({
        tasks: z.array(z.object({
          id: z.number().int(), name: z.string(), state: z.string(), completed: z.boolean(),
          due_at: z.string().optional(), parent: ParentOutput.nullable(),
        })),
        pagination: PaginationWithScopeOutput,
        applied_filters: z.object({ assignee_email: z.string(), states: z.array(z.string()).optional() }),
        scan: CandidateScanOutput,
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async input => {
      try {
        const email = input.assignee_email.trim().toLowerCase();
        const assignee = await resolvePersonalGroup(ctx.client, email);
        const states = new Set(input.states?.map(state => state.toLowerCase()));
        // Assigned is the task state filter with a live positive control.
        const nativeState = states.size === 1 && states.has('assigned');
        const localState = states.size > 0 && !nativeState;
        const applied_filters = { assignee_email: email, ...(input.states?.length ? { states: input.states } : {}) };
        const response = assignee
          ? await ctx.client.get<unknown>('/tasksv2.json', {
            assigned_to: [assignee.id], ...(nativeState ? { state: ['Assigned'] } : {}),
            layout: 'long', page: input.page, per_page: input.per_page,
          })
          : undefined;
        const rows = response ? requireListArray(response.body) : [];
        const mapped = rows.map(value => {
          const raw = record(value);
          const id = wireId(raw?.id);
          const task = toTask(raw);
          if (!raw || !id || !task || !assignee || !matchesPersonalGroup(raw.assignee, assignee) ||
            (states.size && !task.state.trim()) || (nativeState && !states.has(task.state.trim().toLowerCase()))) {
            throw new InputError('SWSD returned an unreadable task or a task outside the requested assignee or state scope.');
          }
          return { id, name: task.name.slice(0, MAX_LABEL_CHARS), state: task.state.slice(0, MAX_LABEL_CHARS),
            completed: task.completed, due_at: task.due_at, parent: projectParent(raw.parent) };
        });
        const observed = response && new PageWalk(input.page).observe(input.page, response, mapped);
        const tasks = (observed?.items ?? []).filter(task => !localState || states.has(task.state.trim().toLowerCase()));
        const pagination = observed ? withTotalScope(observed.pagination, localState, true, tasks.length, observed.complete)
          : emptyPagination(input.page, input.per_page);
        return structuredResult({
          tasks, pagination, applied_filters,
          scan: { candidates_scanned: rows.length, matches_in_page: tasks.length,
            unscanned_candidates_remain: hasUnscannedCandidates(pagination), client_filter_applied: localState,
            ...(observed?.incomplete ? { incomplete: true as const } : {}) },
        }, `Returned ${tasks.length} assigned tasks on page ${pagination.page}.` +
          (observed?.incomplete ? ' SWSD returned incomplete results.' : ''));
      } catch (error) {
        return mapSwsdError(error);
      }
    },
  );
}
