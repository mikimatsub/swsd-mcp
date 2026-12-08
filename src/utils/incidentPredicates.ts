import type { SwsdClient } from '../swsd/client.js';
import { passesUpdatedCutoff } from './incidentDates.js';
import type { IncidentTimestamp } from './incidentTimestamp.js';
import { hydrateFilterRecord } from './verifiedFilterRecord.js';

export async function verifyIncidentPredicates(
  client: SwsdClient, id: number, row: Record<string, unknown>, cutoff: IncidentTimestamp | undefined,
  predicate?: (row: Record<string, unknown>) => boolean | undefined,
  scope?: (row: Record<string, unknown>) => void,
) {
  const evaluate = (current: Record<string, unknown>) => {
    const date = passesUpdatedCutoff(current.updated_at, cutoff);
    const matches = predicate ? predicate(current) : true;
    return date === false || matches === false ? false : date && matches;
  };
  const match = evaluate(row);
  if (match !== undefined) return { match, row };

  const hydrated = { ...row };
  try {
    await hydrateFilterRecord(client, hydrated, id, { collection: 'incidents', key: 'incident' }, { layout: 'long' });
    scope?.(hydrated);
    return { match: evaluate(hydrated), row: hydrated };
  } catch {
    // Keep the observed candidates and report the exact match count as unknown.
    return { match: undefined, row };
  }
}
