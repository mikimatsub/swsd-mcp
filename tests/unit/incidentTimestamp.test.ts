import { describe, expect, it } from 'vitest';
import { verifyWrite } from '../../src/tools/shared/writeResult.js';
import { matchesStoredDate } from '../../src/utils/incidentTimestamp.js';

describe('matchesStoredDate', () => {
  it.each([
    ['2026-12-10T04:38:30.548Z', '2026-12-09T23:38:30.000-05:00', true],
    ['2026-12-10T04:38:30.548Z', '2026-12-09T23:38:31.000-05:00', true],
    ['2026-12-10T04:38:30.000Z', '2026-12-09T23:38:29.999-05:00', true],
    ['2026-12-10T04:38:30.548Z', '2026-12-09T23:38:31.548-05:00', false],
    ['2026-12-10T04:38:30.548Z', '2026-12-09T23:38:29.548-05:00', false],
    ['2026-12-10T04:38:30.5481Z', '2026-12-09T23:38:31.548-05:00', true],
    ['2026-12-10T04:38:30.548Z', '2026-12-09T23:38:31.5481-05:00', false],
    ['1969-12-31T23:59:59.548Z', '1970-01-01T00:00:00.000Z', true],
    ['2026-12-09', '2026-12-09T23:38:30.000-05:00', true],
    ['2026-12-10', '2026-12-09T23:38:30.000-05:00', false],
    ['2026-12-10T00:00:00.000Z', '2026-12-10', false],
    ['2026-12-10T04:38:30.548Z', null, false],
    ['2026-12-10T04:38:30.548Z', '2026-02-30T04:38:30.000Z', undefined],
  ])('compares %s with %s as %s', (requested, stored, match) => {
    expect(matchesStoredDate(requested, stored)).toBe(match);
  });
});

it.each([
  { key: 'problem', field: 'created_at' },
  { key: 'time_track', field: 'created_at' },
  { key: 'purchase_order', field: 'due_date' },
])('uses the same precision for $key timestamps at the shared verifier boundary', async ({ key, field }) => {
  const requested = '2026-12-10T04:38:30.548Z';
  const stored = '2026-12-09T23:38:30.000-05:00';
  const evidence = await verifyWrite({ body: { id: 42 }, status: 200, headers: new Headers() },
    key, 42, { [field]: requested }, async () => ({ [key]: { id: '42', [field]: stored } }));
  expect(evidence).toMatchObject({
    storedMismatches: [], receiptMismatches: [], missing: [], warnings: [expect.stringContaining(stored)], raw: { [field]: stored },
  });
});
