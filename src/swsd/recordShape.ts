/** Read only the named envelope documented for this resource, or a bare row. */
export function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

export function positiveId(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** Several documented SWSD record IDs are either integers or decimal strings. */
export function wireId(value: unknown): number | undefined {
  return positiveId(typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value);
}

export function unwrapRecord(value: unknown, key: string): Record<string, unknown> | undefined {
  const outer = record(value);
  if (!outer || !Object.hasOwn(outer, key)) return outer;
  const inner = record(outer[key]);
  if (!inner || (Object.hasOwn(outer, 'id') && outer.id !== inner.id && (wireId(outer.id) === undefined || wireId(outer.id) !== wireId(inner.id)))) return undefined;
  return inner;
}

export function normalizedEmail(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim().toLowerCase() || undefined : undefined;
}

/** A personal group can be returned as a user with a separate group identity. */
export function groupRecord(value: unknown) {
  const raw = unwrapRecord(value, 'group');
  const recordId = wireId(raw?.id);
  if (!raw || recordId === undefined) return undefined;
  const isUser = typeof raw.is_user === 'boolean' ? raw.is_user : undefined;
  if (!Object.hasOwn(raw, 'group_id')) return { raw, id: recordId, isUser };
  const id = wireId(raw.group_id);
  if (id === undefined || (isUser !== true && id !== recordId)) return undefined;
  return { raw, id, isUser, userId: isUser === true ? recordId : undefined };
}
