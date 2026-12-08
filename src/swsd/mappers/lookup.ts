import { groupRecord, unwrapRecord, wireId } from '../recordShape.js';
import type {
  CategorySummary,
  UserSummary,
  GroupSummary,
  SiteSummary,
  DepartmentSummary,
  RoleSummary,
} from '../types.js';

export function toCategorySummary(value: unknown): CategorySummary | null {
  const raw = unwrapRecord(value, 'category');
  if (!raw) return null;
  const id = numberOrNull(raw.id);
  if (id === null) return null;
  return {
    id,
    name: stringOrEmpty(raw.name),
    parent_id: numberOrUndefined(raw.parent_id),
    children: Array.isArray(raw.children)
      ? raw.children
          .map((c) => (isPlainObject(c) ? { id: numberOrNull(c.id), name: stringOrEmpty(c.name) } : null))
          .filter((c): c is { id: number; name: string } => c !== null && c.id !== null)
          .map((c) => ({ id: c.id, name: c.name }))
      : undefined,
    default_assignee_id: numberOrUndefined(raw.default_assignee_id),
  };
}

export function toUserSummary(value: unknown): UserSummary | null {
  const raw = unwrapRecord(value, 'user');
  if (!raw) return null;
  const id = numberOrNull(raw.id);
  if (id === null) return null;
  return {
    id,
    name: stringOrEmpty(raw.name),
    email: stringOrUndefined(raw.email),
    disabled: typeof raw.disabled === 'boolean' ? raw.disabled : false,
    available_for_assignment:
      typeof raw.available_for_assignment === 'boolean' ? raw.available_for_assignment : undefined,
    role: nestedString(raw.role, 'name'),
    site: nestedString(raw.site, 'name') ?? stringOrUndefined(raw.site),
    department: nestedString(raw.department, 'name') ?? stringOrUndefined(raw.department),
    title: stringOrUndefined(raw.title),
  };
}

export function toGroupSummary(value: unknown): GroupSummary | null {
  const group = groupRecord(value);
  if (!group) return null;
  const { raw, id, isUser, userId } = group;
  const memberships = Array.isArray(raw.memberships) ? raw.memberships.filter(value =>
    !isPlainObject(value) || value.is_user !== false) : undefined;
  const memberCount = memberships?.every(value => isPlainObject(value) && wireId(value.id) !== undefined)
    ? memberships.length : undefined;
  return {
    id,
    ...(isUser !== undefined ? { is_user: isUser } : {}),
    ...(userId !== undefined ? { user_id: userId } : {}),
    name: stringOrEmpty(raw.name),
    description: stringOrUndefined(raw.description),
    disabled: typeof raw.disabled === 'boolean' ? raw.disabled : false,
    ...(memberCount !== undefined ? { member_count: memberCount } : {}),
  };
}

export function toSiteSummary(value: unknown): SiteSummary | null {
  const raw = unwrapRecord(value, 'site');
  if (!raw) return null;
  const id = numberOrNull(raw.id);
  if (id === null) return null;
  return {
    id,
    name: stringOrEmpty(raw.name),
    location: stringOrUndefined(raw.location),
    description: stringOrUndefined(raw.description),
    time_zone: stringOrUndefined(raw.time_zone),
  };
}

export function toDepartmentSummary(value: unknown): DepartmentSummary | null {
  const raw = unwrapRecord(value, 'department');
  if (!raw) return null;
  const id = numberOrNull(raw.id);
  if (id === null) return null;
  return {
    id,
    name: stringOrEmpty(raw.name),
    description: stringOrUndefined(raw.description),
  };
}

export function toRoleSummary(value: unknown): RoleSummary | null {
  const raw = unwrapRecord(value, 'role');
  if (!raw) return null;
  const id = numberOrNull(raw.id);
  if (id === null) return null;
  return {
    id,
    name: stringOrEmpty(raw.name),
    description: stringOrUndefined(raw.description),
  };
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

function nestedString(parent: unknown, key: string): string | undefined {
  if (!isPlainObject(parent)) return undefined;
  const v = parent[key];
  return typeof v === 'string' ? v : undefined;
}

export interface GroupMember {
  membership_id: number;
  id?: number;
  name: string;
  email?: string;
}

/**
 * Members of a group from `GET /groups/{id}.json`. Per the SWSD API spec
 * (apidoc.samanage.com, Group → getGroupById) `memberships[]` contains
 * `{ id, user: "Name" }`: id identifies the membership, not the user.
 * Only an explicit user_id or nested user.id identifies the user.
 */
export function toGroupMembers(raw: unknown): GroupMember[] {
  if (!isPlainObject(raw) || !Array.isArray(raw.memberships)) return [];
  const out: GroupMember[] = [];
  for (const m of raw.memberships) {
    if (!isPlainObject(m) || m.is_user === false) continue;
    const membership_id = numberOrNull(m.id);
    if (membership_id === null) continue;
    const user = isPlainObject(m.user) ? m.user : undefined;
    out.push({
      membership_id,
      id: numberOrUndefined(m.user_id) ?? numberOrUndefined(user?.id),
      name: stringOrUndefined(m.user) ?? stringOrUndefined(user?.name) ?? stringOrEmpty(m.name),
      email: stringOrUndefined(user?.email) ?? stringOrUndefined(m.email),
    });
  }
  return out;
}

/** Group ids a user belongs to (`group_ids` on `GET /users/{id}.json`). */
export function toUserGroupIds(raw: unknown): number[] | undefined {
  if (!isPlainObject(raw) || !Array.isArray(raw.group_ids)) return undefined;
  return raw.group_ids
    .map((g) => numberOrNull(g))
    .filter((g): g is number => g !== null);
}
