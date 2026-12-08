import type { SwsdClient, SwsdMutationResult } from '../../swsd/client.js';
import { unwrapRecord } from '../../swsd/recordShape.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';

export function isWriteAcknowledgement({ body, status }: SwsdMutationResult<unknown>) {
  return status === 204 || status === 205 || body == null ||
    (typeof body === 'string' && ['', 'ok'].includes(body.trim().toLowerCase()));
}

/** A successful mutation may supply a record, an acknowledgement, or no body. */
export async function mutationRecord<T extends { id: number }>(
  response: SwsdMutationResult<unknown>,
  key: string,
  map: (raw: Record<string, unknown> | undefined) => T | null,
  target?: { client: SwsdClient; path: string; id: number; query?: Record<string, unknown>; readBack?: true },
): Promise<T | null> {
  if (!target?.readBack) {
    const projected = map(unwrapRecord(response.body, key));
    if (!target || projected?.id === target.id) return projected;
  }
  if (!target || (!target.readBack && !isWriteAcknowledgement(response))) return null;
  try {
    const { body } = await target.client.get(target.path, target.query, undefined, { detail: true });
    const current = map(unwrapRecord(body, key));
    return current?.id === target.id ? current : null;
  } catch {
    return null;
  }
}

/** Never invite a duplicate write when SWSD has already acknowledged it. */
export function acknowledgedWrite(status: number, action: string, fields: Record<string, unknown> = {}) {
  const warning = 'SWSD acknowledged the write. The resulting record could not be verified. Check SWSD before repeating the operation.';
  return structuredResult({ ...fields, acknowledged: true, status, warning }, `${action}. ${warning}`);
}

export function unresolvedWrite(response: SwsdMutationResult<unknown>, shape: string, action: string, fields?: Record<string, unknown>) {
  return isWriteAcknowledgement(response) ? acknowledgedWrite(response.status, action, fields)
    : toolError(`Could not parse ${shape} response from SWSD.`, 'Check SWSD before repeating the operation.');
}
