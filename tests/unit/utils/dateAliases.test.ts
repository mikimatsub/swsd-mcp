import { describe, it, expect, vi, afterEach } from 'vitest';
import { parseDateAlias } from '../../../src/utils/dateAliases.js';
import { passesUpdatedCutoff, planIncidentDates } from '../../../src/utils/incidentDates.js';

describe('parseDateAlias', () => {
  afterEach(() => vi.useRealTimers());

  it('returns null for non-aliases (passes through)', () => {
    expect(parseDateAlias('2026-04-30')).toBe(null);
    expect(parseDateAlias('2026-04-30T12:00:00Z')).toBe(null);
    expect(parseDateAlias('garbage')).toBe(null);
  });

  it('parses 7d relative to now', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T15:00:00Z'));
    expect(parseDateAlias('7d')).toBe('2026-04-30');
  });

  it('parses 1w same as 7d', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T15:00:00Z'));
    expect(parseDateAlias('1w')).toBe('2026-04-30');
  });

  it('parses 30d', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T15:00:00Z'));
    expect(parseDateAlias('30d')).toBe('2026-04-07');
  });

  it('preserves the time of day for hour aliases', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T15:00:00Z'));
    expect(parseDateAlias('24h')).toBe('2026-05-06T15:00:00.000Z');
  });

  it('rejects unsupported aliases (returns null)', () => {
    expect(parseDateAlias('1y')).toBe(null);
    expect(parseDateAlias('2months')).toBe(null);
  });

  it('trims whitespace before matching', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T15:00:00Z'));
    expect(parseDateAlias('  7d  ')).toBe('2026-04-30');
  });

  it('rejects zero and negative values', () => {
    expect(parseDateAlias('0d')).toBe(null);
    expect(parseDateAlias('-1d')).toBe(null);
  });

  it('rejects values that exceed 365', () => {
    expect(parseDateAlias('366d')).toBe(null);
    expect(parseDateAlias('500d')).toBe(null);
  });
});

describe('planIncidentDates', () => {
  const now = new Date('2026-05-07T15:00:00Z');

  it('leaves the date constraints empty when none are supplied', () => {
    expect(planIncidentDates({}, now)).toEqual({ params: {}, dates: {}, cutoff: undefined });
  });

  it('uses an exact midnight cutoff for a relative day alias', () => {
    const result = planIncidentDates({ updated_within: '7d' }, now);
    expect(result.dates).toEqual({ updated_from: '2026-04-30T00:00:00.000Z' });
    expect(result.params).toEqual({ updated_from: '2026-04-29' });
  });

  it('respects explicit updated_from over updated_within', () => {
    const result = planIncidentDates({ updated_within: '7d', updated_from: '2026-01-01' }, now);
    expect(result).toEqual({ params: { updated_from: '2026-01-01' }, dates: { updated_from: '2026-01-01' }, cutoff: undefined });
  });

  it('widens timestamps to the previous date and keeps the exact cutoff', () => {
    const plan = planIncidentDates({ updated_from: '2026-11-04T00:30:00Z' }, now);
    expect(plan.params).toEqual({ updated_from: '2026-11-03' });
    expect(passesUpdatedCutoff('2026-11-04T00:30:00Z', plan.cutoff)).toBe(true);
    expect(passesUpdatedCutoff('2026-11-03T20:29:00-04:00', plan.cutoff)).toBe(false);
    expect(passesUpdatedCutoff(undefined, plan.cutoff)).toBeUndefined();
    expect(passesUpdatedCutoff('2026-11-03', plan.cutoff)).toBeUndefined();
    expect(passesUpdatedCutoff(undefined)).toBe(true);
  });
});

