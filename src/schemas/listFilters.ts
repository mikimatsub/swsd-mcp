import type { z } from 'zod';

const assignmentKeys = ['assigned_to_group', 'assignee_email', 'group', 'group_assignee_id'] as const;
const normalizeKey = (key: string) => key.toLowerCase().replace(/[_-]/g, '');

function nearMatch(key: string, expected: string): boolean {
  if (Math.abs(key.length - expected.length) > 1) return false;
  if (key.length > expected.length) return nearMatch(expected, key);
  let i = 0;
  while (i < key.length && key[i] === expected[i]) i++;
  if (key.length < expected.length) return key.slice(i) === expected.slice(i + 1);
  return key.slice(i + 1) === expected.slice(i + 1) ||
    (key[i] === expected[i + 1] && key[i + 1] === expected[i] && key.slice(i + 2) === expected.slice(i + 2));
}

/** Keep extension properties open and report unsupported or misspelled scope filters. */
export function validateListFilters<T extends z.ZodRawShape>(
  schema: z.ZodObject<T>, filterKeys: readonly string[] = assignmentKeys,
) {
  const filters = filterKeys.map(key => ({
    key, normalized: normalizeKey(key), supported: Object.hasOwn(schema.shape, key),
  }));
  return schema.loose().superRefine((input, ctx) => {
    for (const key of Object.keys(input)) {
      if (Object.hasOwn(schema.shape, key)) continue;
      const normalized = normalizeKey(key);
      const intended = filters.find(filter => filter.normalized === normalized) ??
        filters.find(filter => filter.supported && nearMatch(normalized, filter.normalized));
      if (!intended) continue;
      const message = intended.supported ? `Use ${intended.key} for this filter.`
        : `This tool does not support the ${intended.key} filter.`;
      ctx.addIssue({ code: 'custom', path: [key], message });
    }
  }).overwrite(input => Object.fromEntries(Object.entries(input)
    .filter(([key]) => Object.hasOwn(schema.shape, key))) as typeof input);
}
