import { parseDateAlias } from './dateAliases.js';
import { InputError } from './idResolver.js';
import {
  compareIncidentTimestamps, formatIncidentTimestamp, parseIncidentTimestamp, type IncidentTimestamp,
} from './incidentTimestamp.js';

const EARLY_DATE = '1970-01-01';

interface DateFilters {
  created_from?: string;
  created_to?: string;
  updated_from?: string;
  updated_to?: string;
  updated_within?: string;
}

function parseBound(value: string | undefined): IncidentTimestamp | undefined {
  if (!value) return undefined;
  const bound = parseIncidentTimestamp(value);
  if (!bound) throw new InputError('Supply a valid incident date or time with a timezone.');
  return bound;
}

export function planIncidentDates(input: DateFilters, now = new Date()) {
  const alias = !input.updated_from && input.updated_within ? parseDateAlias(input.updated_within, now) : null;
  const dates: Record<string, string> = {};
  let cutoff: IncidentTimestamp | undefined;
  for (const field of ['created', 'updated'] as const) {
    const fromKey = `${field}_from` as const;
    const toKey = `${field}_to` as const;
    const relative = field === 'updated' && alias !== null
      ? alias.length === 10 ? alias + 'T00:00:00.000Z' : alias : undefined;
    const to = input[toKey];
    const requestedFrom = input[fromKey] ?? relative;
    const from = requestedFrom ?? (to ? EARLY_DATE : undefined);
    const start = parseBound(from);
    const end = parseBound(to);
    const exactFrom = from !== undefined && from.length > 10;
    const exactTo = to !== undefined && to.length > 10;
    if (start && end && (exactFrom === exactTo || !requestedFrom) && compareIncidentTimestamps(start, end) > 0) {
      throw new InputError(`${fromKey} must be on or before ${toKey}. Supply an explicit earlier ${fromKey} for historical ranges.`);
    }
    if (from && start) dates[fromKey] = exactFrom ? formatIncidentTimestamp(start) : from;
    if (to && end) dates[toKey] = exactTo ? formatIncidentTimestamp(end) : to;
    if (field === 'updated' && exactFrom) cutoff = start;
  }
  const params = { ...dates };
  if (cutoff) params.updated_from = new Date(cutoff.secondMs - 86_400_000).toISOString().split('T')[0]!;
  return { params, dates, cutoff };
}

/** The exact cutoff is local because SWSD's coarse lower bound may skip same-day rows. */
export function passesUpdatedCutoff(updatedAt: unknown, cutoff?: IncidentTimestamp): boolean | undefined {
  if (!cutoff) return true;
  if (typeof updatedAt !== 'string' || !updatedAt.includes('T')) return undefined;
  const updated = parseIncidentTimestamp(updatedAt);
  return updated && compareIncidentTimestamps(updated, cutoff) >= 0;
}
