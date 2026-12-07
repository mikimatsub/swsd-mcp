import { IsoDateOrDateTimeInput } from '../schemas/limits.js';

export interface IncidentTimestamp {
  /** UTC epoch milliseconds at the start of the second. */
  secondMs: number;
  /** Decimal digits with trailing zeros removed. */
  fraction: string;
}

/** Validate the calendar date before Date can roll it over. Keep every fractional digit. */
export function parseIncidentTimestamp(value: unknown): IncidentTimestamp | undefined {
  const parsed = IsoDateOrDateTimeInput.safeParse(value);
  if (!parsed.success) return undefined;
  const ms = Date.parse(parsed.data);
  if (!Number.isFinite(ms)) return undefined;
  const fraction = parsed.data.match(/\.(\d+)/)?.[1]?.replace(/0+$/, '') ?? '';
  return { secondMs: Math.floor(ms / 1_000) * 1_000, fraction };
}

export function formatIncidentTimestamp(value: IncidentTimestamp): string {
  return new Date(value.secondMs).toISOString().replace(/\.000Z$/, '.' + value.fraction.padEnd(3, '0') + 'Z');
}

export function compareIncidentTimestamps(left: IncidentTimestamp, right: IncidentTimestamp): number {
  return left.secondMs - right.secondMs || (left.fraction > right.fraction ? 1 : left.fraction < right.fraction ? -1 : 0);
}
