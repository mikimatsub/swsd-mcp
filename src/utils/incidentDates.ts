import { parseDateAlias, planUpdatedFrom } from './dateAliases.js';
import { InputError } from './idResolver.js';

const EARLY_DATE = '1970-01-01';

interface DateFilters {
  created_from?: string;
  created_to?: string;
  updated_from?: string;
  updated_to?: string;
  updated_within?: string;
}

function normalize(value: string | undefined): string | undefined {
  return value && value.length > 10 ? new Date(value).toISOString() : value;
}

export function planIncidentDates(input: DateFilters, now = new Date()) {
  const alias = !input.updated_from && input.updated_within ? parseDateAlias(input.updated_within, now) : null;
  const dates: Record<string, string> = {};
  for (const field of ['created', 'updated'] as const) {
    const fromKey = `${field}_from` as const;
    const toKey = `${field}_to` as const;
    const relative = field === 'updated' && alias !== null
      ? alias.length === 10 ? alias + 'T00:00:00.000Z' : alias : undefined;
    const to = normalize(input[toKey]);
    const requestedFrom = normalize(input[fromKey] ?? relative);
    const from = requestedFrom ?? (to ? EARLY_DATE : undefined);
    if (to && from && ((from.length === to.length && from > to) ||
      (!requestedFrom && to.slice(0, 10) < EARLY_DATE))) {
      throw new InputError(`${fromKey} must be on or before ${toKey}. Supply an explicit earlier ${fromKey} for historical ranges.`);
    }
    if (from) dates[fromKey] = from;
    if (to) dates[toKey] = to;
  }
  const updated = planUpdatedFrom(dates.updated_from);
  const params = { ...dates };
  if (updated.upstream) params.updated_from = updated.upstream;
  return { params, dates, cutoffMs: updated.cutoffMs };
}
