import { validateListFilters } from '../../schemas/listFilters.js';
import { createHash } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { PaginationParams } from '../../schemas/common.js';
import { EmailInput, MAX_FILTER_ITEMS, MAX_LABEL_CHARS } from '../../schemas/limits.js';
import { PaginationWithScopeOutput } from '../../schemas/output.js';
import { CandidateScanOutput } from '../../schemas/incidentOutput.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError, SwsdHttpError } from '../../swsd/errors.js';
import { requireListArray } from '../../swsd/list-helper.js';
import { toTask } from '../../swsd/mappers/task.js';
import { emptyPagination, hasUnscannedCandidates, PageWalk, withTotalScope } from '../../swsd/pagination.js';
import { record, wireId } from '../../swsd/recordShape.js';
import { InputError } from '../../utils/idResolver.js';
import { matchesPersonalGroup, resolvePersonalGroup } from '../../utils/personalGroupResolver.js';
import { parseIncidentTimestamp } from '../../utils/incidentTimestamp.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const parentTypes = ['incident', 'problem', 'change', 'release'] as const;
const legacyTasks = new Set<string>();
const ParentHref = z.url({ protocol: /^https?$/ });
const Input = PaginationParams.extend({
  assignee_email: EmailInput.describe('Email of the person whose assigned tasks to list.'),
  states: z.array(z.string().trim().min(1).max(MAX_LABEL_CHARS)).max(MAX_FILTER_ITEMS).optional()
    .describe('Task state labels to include, for example Assigned.'),
  result_format: z.enum(['parent_link']).optional().describe('Opt in to parent.href when SWSD supplies it.'),
});
const ParentOutput = z.object({
  type: z.enum(parentTypes),
  id: z.number().int(),
  number: z.number().int().optional(),
  name: z.string().optional(),
});
const LinkedParentOutput = ParentOutput.extend({ href: ParentHref.optional() });
const TaskOutput = z.object({
  id: z.number().int(), name: z.string(), state: z.string(), completed: z.boolean(),
  due_at: z.string().optional(), parent: ParentOutput.nullable(),
});
const Output = z.object({
  tasks: z.array(TaskOutput),
  pagination: PaginationWithScopeOutput,
  applied_filters: z.object({ assignee_email: z.string(), states: z.array(z.string()).optional() }),
  scan: CandidateScanOutput,
});

function projectParent(value: unknown, includeHref: boolean) {
  const parent = record(value);
  if (!parent) return null;
  if (typeof parent.class === 'string') {
    const type = parentTypes.find(type => type === String(parent.class).toLowerCase());
    const id = wireId(parent.id);
    const href = ParentHref.safeParse(parent.href);
    return type && id ? { type, id, ...(includeHref && href.success ? { href: href.data } : {}) } : null;
  }
  const keys = parentTypes.filter(type => Object.hasOwn(parent, type));
  const type = keys[0];
  if (keys.length !== 1 || !type) return null;
  const detail = record(parent[type]);
  const id = wireId(detail?.id);
  if (!id) return null;
  return { type, id, number: wireId(detail?.number),
    name: typeof detail?.name === 'string' ? detail.name.slice(0, MAX_LABEL_CHARS) : undefined };
}

function legacyTaskState(raw: Record<string, unknown>) {
  const state = typeof raw.state === 'string' ? raw.state.trim() : '';
  const completedByState = state ? state.toLowerCase() === 'completed' : undefined;
  const completedByDate = parseIncidentTimestamp(raw.completed_at) ? true : raw.completed_at === null ? false : undefined;
  const completedByFlag = typeof raw.is_complete === 'boolean' ? raw.is_complete : undefined;
  const completed = completedByDate ?? completedByFlag ?? completedByState;
  if (completed === undefined) throw new InputError('SWSD returned a task without verifiable completion data.');
  if ([completedByState, completedByDate, completedByFlag].some(value => value !== undefined && value !== completed)) {
    throw new InputError('SWSD returned contradictory task state and completion evidence.');
  }
  return { state: state || (completed ? 'Completed' : ''), completed };
}

async function readAssignedTasks(ctx: ToolContext, assignedTo: number, page: number, per_page: number, nativeState: boolean) {
  const key = createHash('sha256').update(JSON.stringify([ctx.env.SWSD_BASE_URL, ctx.token])).digest('hex');
  const assignment = { assigned_to: [assignedTo] };
  if (!legacyTasks.has(key)) {
    try {
      const response = await ctx.client.get<unknown>('/tasksv2.json', {
        ...assignment, ...(nativeState ? { state: ['Assigned'] } : {}), layout: 'long', page, per_page,
      });
      return { response, legacy: false };
    } catch (error) {
      if (!(error instanceof SwsdHttpError) || error.status !== 404) throw error;
    }
  }
  const response = await ctx.client.get<unknown>('/tasks.json', { ...assignment, page, per_page });
  if (legacyTasks.size >= 128) legacyTasks.delete(legacyTasks.values().next().value!);
  legacyTasks.add(key);
  return { response, legacy: true };
}

export function registerListTasks(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_tasks',
    {
      description: 'List tasks assigned to a specified person across SWSD tickets. Resolves their verified personal group and can filter by task states. Returns a compact parent record when SWSD supplies one.',
      inputSchema: validateListFilters(Input),
      outputSchema: z.union([Output, Output.extend({ tasks: z.array(TaskOutput.extend({ parent: LinkedParentOutput.nullable() })) })]),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async input => {
      try {
        const email = input.assignee_email.trim().toLowerCase();
        const assignee = await resolvePersonalGroup(ctx.client, email);
        const states = new Set(input.states?.map(state => state.toLowerCase()));
        // Assigned is the task state filter with a live positive control.
        const nativeState = states.size === 1 && states.has('assigned');
        const applied_filters = { assignee_email: email, ...(input.states?.length ? { states: input.states } : {}) };
        const page = assignee
          ? await readAssignedTasks(ctx, assignee.id, input.page, input.per_page, nativeState)
          : undefined;
        const response = page?.response;
        const localState = states.size > 0 && (!nativeState || page?.legacy === true);
        const rows = response ? requireListArray(response.body) : [];
        const mapped = rows.map(value => {
          const raw = record(value);
          const id = wireId(raw?.id);
          const task = toTask(raw);
          if (!raw || !id || !task || !assignee || !matchesPersonalGroup(raw.assignee, assignee)) {
            throw new InputError('SWSD returned an unreadable task or a task outside the requested assignee or state scope.');
          }
          const { state, completed } = page?.legacy ? legacyTaskState(raw) : task;
          const label = state.trim().toLowerCase();
          const completionOnly = page?.legacy && states.size === 1 && states.has('completed');
          const matchesState = (states.has('completed') && completed && page?.legacy === true) || states.has(label);
          if ((states.size && !label && !completionOnly) || (nativeState && !localState && !matchesState)) {
            throw new InputError('SWSD returned a task without a verifiable requested state. Retry without the states filter or check parent tasks.');
          }
          return { id, matchesState, task: { id, name: task.name.slice(0, MAX_LABEL_CHARS),
            state: state.slice(0, MAX_LABEL_CHARS), completed, due_at: task.due_at,
            parent: projectParent(raw.parent, input.result_format === 'parent_link') } };
        });
        const observed = response && new PageWalk(input.page).observe(input.page, response, mapped,
          { probeToEnd: Boolean(response.collection) || page?.legacy === true });
        const tasks = (observed?.items ?? []).flatMap(row => !localState || row.matchesState ? [row.task] : []);
        const pagination = observed ? withTotalScope(observed.pagination, localState, true, tasks.length, observed.complete)
          : emptyPagination(input.page, input.per_page);
        return structuredResult({
          tasks, pagination, applied_filters,
          scan: { candidates_scanned: rows.length, matches_in_page: tasks.length,
            unscanned_candidates_remain: hasUnscannedCandidates(pagination), client_filter_applied: localState },
        }, `Returned ${tasks.length} assigned tasks on page ${pagination.page}.` +
          (observed?.incomplete ? ' SWSD returned incomplete results.' : ''),
        observed?.incomplete ? { 'swsd/incomplete': true } : undefined);
      } catch (error) {
        return mapSwsdError(error);
      }
    },
  );
}
