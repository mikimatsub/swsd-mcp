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
