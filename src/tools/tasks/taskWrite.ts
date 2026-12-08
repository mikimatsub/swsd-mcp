import type { SwsdClient } from '../../swsd/client.js';
import { readIncidentTask } from '../../swsd/incidentTasks.js';
import { compareIncidentTimestamps, parseIncidentTimestamp } from '../../utils/incidentTimestamp.js';

export async function taskReadBack(client: SwsdClient, incidentId: number, taskId: number) {
  try {
    return await readIncidentTask(client, incidentId, taskId);
  } catch {
    return undefined;
  }
}

export function taskDueWarning(requested: string | undefined, stored: string | undefined) {
  if (requested === undefined) return undefined;
  const recommendation = 'Use a date-only value (YYYY-MM-DD) to reliably set the calendar day.';
  if (stored === undefined) return `Could not verify the stored due_at in SWSD. ${recommendation}`;
  const storedTime = parseIncidentTimestamp(stored);
  if (requested.length === 10) {
    if (storedTime && stored.slice(0, 10) === requested) return undefined;
  } else {
    const requestedTime = parseIncidentTimestamp(requested);
    if (requestedTime && storedTime && compareIncidentTimestamps(requestedTime, storedTime) === 0) return undefined;
  }
  return `SWSD stored due_at as ${stored}. The requested value was ${requested}. ${recommendation}`;
}
