import type { CommentSummary } from '../types.js';
import { wireId } from '../recordShape.js';

export function toCommentSummary(raw: unknown): CommentSummary | null {
  if (!isPlainObject(raw)) return null;
  const id = wireId(raw.id);
  if (id === undefined) return null;
  return {
    id,
    body: stringOrEmpty(raw.body),
    is_private: typeof raw.is_private === 'boolean' ? raw.is_private : false,
    author_email: nestedString(raw.user, 'email') ?? nestedString(raw.commenter, 'email'),
    author_name: nestedString(raw.user, 'name') ?? nestedString(raw.commenter, 'name'),
    created_at: stringOrUndefined(raw.created_at),
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function stringOrEmpty(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function stringOrUndefined(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function nestedString(parent: unknown, key: string): string | undefined {
  if (!isPlainObject(parent)) return undefined;
  const v = parent[key];
  return typeof v === 'string' ? v : undefined;
}
