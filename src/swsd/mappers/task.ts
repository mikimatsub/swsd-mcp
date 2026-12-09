import type { TaskSummary } from '../types.js';
import { record, wireId } from '../recordShape.js';
import { parseIncidentTimestamp } from '../../utils/incidentTimestamp.js';

/**
 * Wire shape for SWSD incident sub-tasks (from `/incidents/{id}/tasks.json`,
 * also surfaced inline as `tasks[]` in incident `?layout=long` responses):
 *
 *   {
 *     "id":          <number>,
 *     "name":        "<string>",
 *     "description": "<HTML>",            // optional, may be empty
 *     "state":       "New" | "In Progress" | "Completed",
 *     "position":    <number>,            // ordering within the parent incident
 *     "assignee":    { id, name, email } | null,
 *     "due_at":      "<ISO 8601>" | null,
 *     "created_at":  "<ISO>",
 *     "updated_at":  "<ISO>"
 *   }
 *
 * Live task rows can instead supply only completed_at for completion.
 */
export function taskCompletion(raw: Record<string, unknown>): boolean | undefined {
  if (typeof raw.is_complete === 'boolean') return raw.is_complete;
  if (typeof raw.state === 'string' && raw.state.trim()) return raw.state.trim().toLowerCase() === 'completed';
  return completionTimestamp(raw) === undefined ? undefined : raw.completed_at != null;
}

export function completionTimestamp(raw: Record<string, unknown>): string | null | undefined {
  const value = raw.completed_at;
  if (value === null) return null;
  return typeof value === 'string' && value.includes('T') && parseIncidentTimestamp(value) ? value : undefined;
}

export function toTask(value: unknown): TaskSummary | null {
  const raw = record(value);
  if (!raw) return null;
  const id = wireId(raw.id);
  if (id === undefined) return null;
  const rawState = stringOrEmpty(raw.state);
  const completed = taskCompletion(raw) ?? false;
  const state = typeof raw.is_complete === 'boolean'
    ? completed ? 'Completed' : rawState && rawState.trim().toLowerCase() !== 'completed' ? rawState : 'New'
    : rawState || (completed ? 'Completed' : '');
  return {
    id,
    name: stringOrEmpty(raw.name),
    description: stringOrUndefined(raw.description),
    description_no_html: stringOrUndefined(raw.description_no_html),
    state,
    completed,
    completed_at: completionTimestamp(raw),
    position: numberOrUndefined(raw.position),
    assignee: nestedAssignee(raw.assignee),
    due_at: stringOrUndefined(raw.due_at),
    created_at: stringOrUndefined(raw.created_at),
    updated_at: stringOrUndefined(raw.updated_at),
  };
}

export interface TaskWriteFields {
  name?: string;
  description?: string;
  due_at?: string;
  assignee_email?: string;
  state?: string;
  is_complete?: boolean;
}

export function toListedTask(raw: unknown, includeCompletedAt?: boolean) {
  const task = toTask(raw);
  if (!task) return null;
  const { completed_at, ...summary } = task;
  return { ...summary, ...(includeCompletedAt && completed_at !== undefined && { completed_at }) };
}

/**
 * Build the SWSD POST/PUT request body for task create/update.
 * Mirrors `buildIncidentWritePayload` — only includes fields explicitly provided.
 *
 * For assignee, SWSD accepts the same `{ email }` lookup-shape used by
 * incidents (see `buildIncidentWritePayload` for the parallel pattern).
 */
export function buildTaskWritePayload(
  fields: TaskWriteFields,
): { task: Record<string, unknown> } {
  const task: Record<string, unknown> = {};
  if (fields.name !== undefined) task.name = fields.name;
  if (fields.description !== undefined) task.description = fields.description;
  if (fields.due_at !== undefined) task.due_at = fields.due_at;
  if (fields.assignee_email !== undefined) task.assignee = { email: fields.assignee_email };
  if (fields.state !== undefined) task.state = fields.state;
  if (fields.is_complete !== undefined) task.is_complete = fields.is_complete;
  return { task };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function numberOrNull(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function numberOrUndefined(v: unknown): number | undefined {
  const n = numberOrNull(v);
  return n === null ? undefined : n;
}

function stringOrEmpty(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function stringOrUndefined(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function nestedAssignee(
  parent: unknown,
): { id?: number; name?: string; email?: string } | undefined {
  if (!isPlainObject(parent)) return undefined;
  const id = numberOrUndefined(parent.id);
  const name = stringOrUndefined(parent.name);
  const email = stringOrUndefined(parent.email);
  if (id === undefined && name === undefined && email === undefined) return undefined;
  return { id, name, email };
}
