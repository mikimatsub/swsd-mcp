import type { SwsdClient } from '../swsd/client.js';
import { passesUpdatedCutoff } from './incidentDates.js';
import type { IncidentTimestamp } from './incidentTimestamp.js';
import { hydrateFilterRecord } from './verifiedFilterRecord.js';

export async function verifyIncidentPredicates(
  client: SwsdClient, id: number, row: Record<string, unknown>, cutoff: IncidentTimestamp | undefined,
  matchText?: (row: Record<string, unknown>) => boolean | undefined,
) {
  const updatedAt = typeof row.updated_at === 'string' ? row.updated_at : undefined;
  const date = passesUpdatedCutoff(updatedAt, cutoff);
  if (date === false) return { match: false };
  const text = matchText ? matchText(row) : true;
  if (text === false) return { match: false };
  if (date && text) return { match: true, updatedAt };

  const hydrated = { ...row };
  try {
    await hydrateFilterRecord(client, hydrated, id, { collection: 'incidents', key: 'incident' }, { layout: 'long' });
  } catch {
    // Keep the observed candidates and report the exact match count as unknown.
    return { match: undefined };
  }
  const verifiedUpdate = date === undefined && typeof hydrated.updated_at === 'string' ? hydrated.updated_at : updatedAt;
  const verifiedDate = date ?? passesUpdatedCutoff(verifiedUpdate, cutoff);
  const verifiedText = text ?? matchText?.(hydrated);
  const match = verifiedDate === false || verifiedText === false ? false : verifiedDate && verifiedText;
  return { match, updatedAt: verifiedUpdate };
}
