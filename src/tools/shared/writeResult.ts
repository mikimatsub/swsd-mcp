import { isDeepStrictEqual } from 'node:util';
import type { SwsdClient, SwsdMutationResult } from '../../swsd/client.js';
import { normalizedEmail, record, unwrapRecord, wireId } from '../../swsd/recordShape.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { formatIncidentTimestamp, matchesStoredDate, parseIncidentTimestamp } from '../../utils/incidentTimestamp.js';

/** Empty and message-only receipts are supported. Reported identities must agree with the target. */
export function deletionReceiptMatches(value: unknown, id: number) {
  const receipt = record(value);
  if (!receipt) return true;
  if (Object.hasOwn(receipt, 'id') && wireId(receipt.id) !== id) return false;
  return !Object.hasOwn(receipt, 'deleted_ids') ||
    (Array.isArray(receipt.deleted_ids) && receipt.deleted_ids.length === 1 && wireId(receipt.deleted_ids[0]) === id);
}

export function isWriteAcknowledgement({ body, status }: SwsdMutationResult<unknown>) {
  return status === 204 || status === 205 || body == null ||
    (typeof body === 'string' && ['', 'ok'].includes(body.trim().toLowerCase()));
}

/** A successful mutation may supply a record, an acknowledgement, or no body. */
export async function mutationRecord<T extends { id: number }>(
  response: SwsdMutationResult<unknown>,
  key: string,
  map: (raw: Record<string, unknown> | undefined) => T | null,
  target?: { client: SwsdClient; path: string; id: number; query?: Record<string, unknown> },
): Promise<T | null> {
  const projected = map(unwrapRecord(response.body, key));
  if (!target || projected?.id === target.id) return projected;
  if (!isWriteAcknowledgement(response)) return null;
  try {
    const { body } = await target.client.get(target.path, target.query, undefined, { detail: true });
    const current = map(unwrapRecord(body, key));
    return current?.id === target.id ? current : null;
  } catch {
    return null;
  }
}

/** Never invite a duplicate write when SWSD has already acknowledged it. */
export function acknowledgedWrite(status: number, action: string, fields: Record<string, unknown> = {},
  hint = 'Check SWSD before repeating the operation.') {
  const warning = `SWSD acknowledged the write. The resulting record could not be verified. ${hint}`;
  return structuredResult({ ...fields, acknowledged: true, verified: false, status, warning }, `${action}. ${warning}`);
}

export function writeDateFields(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => isDateField(key)));
}

function isDateField(key: string) {
  return /_(?:at|date)$/.test(key);
}

function compareField(key: string, expected: unknown, actual: unknown): boolean | undefined {
  if (actual === undefined) return undefined;
  if (isDeepStrictEqual(expected, actual)) return true;
  if (key === 'email' && typeof expected === 'string') {
    return typeof actual === 'string' ? normalizedEmail(actual) === normalizedEmail(expected) : actual === null ? false : undefined;
  }
  if (key === 'id' && wireId(expected) !== undefined) return wireId(expected) === wireId(actual);
  if (typeof expected === 'string' && isDateField(key)) return matchesStoredDate(expected, actual);
  if (key === 'custom_fields_values') {
    const wanted = record(expected)?.custom_fields_value;
    const stored = record(actual)?.custom_fields_value ?? actual;
    if (Array.isArray(wanted) && Array.isArray(stored)) {
      const checks = wanted.map(value => {
        const field = record(value);
        return compareField('value', field?.value, record(stored.find(item => record(item)?.name === field?.name))?.value);
      });
      return combineChecks(checks);
    }
  }
  const fields = record(expected);
  if (fields) {
    if (actual === null) return fields.name === '' && Object.keys(fields).length === 1;
    const stored = record(actual);
    if (stored) return combineChecks(Object.entries(fields).map(([field, value]) => compareField(field, value, stored[field])));
    if (typeof actual === 'string' && Object.keys(fields).length === 1 && typeof fields.name === 'string') {
      return compareField('name', fields.name, actual);
    }
    return undefined;
  }
  return actual === null || typeof expected === typeof actual ? false : undefined;
}

function combineChecks(checks: (boolean | undefined)[]) {
  return checks.includes(false) ? false : checks.includes(undefined) ? undefined : true;
}

function matchesShiftedDate(expected: string, actual: string, shiftMs: number) {
  if (expected.length === 10 || actual.length === 10) return false;
  const timestamp = parseIncidentTimestamp(expected);
  if (!timestamp) return false;
  return matchesStoredDate(formatIncidentTimestamp({ ...timestamp, secondMs: timestamp.secondMs + shiftMs }), actual) === true;
}

export async function readWriteDetail(client: SwsdClient, path: string, query?: Record<string, unknown>) {
  return (await client.get(path, query, undefined, { detail: true })).body;
}

/** Compare requested values with the identity-checked receipt and read-back, preferring readable stored fields. */
export async function verifyWrite(
  response: SwsdMutationResult<unknown>, key: string, id: number, fields: Record<string, unknown>,
  read: () => Promise<unknown>, options: {
    readBack?: boolean;
    stored?: (row: Record<string, unknown>, field: string) => unknown;
    readBackDate?: { field: string; acceptedShiftMs: number };
  } = {},
) {
  const receipt = unwrapRecord(response.body, key);
  const receiptNumber = wireId(receipt?.id) === id ? wireId(receipt?.number) : undefined;
  const dateField = options.readBackDate?.field;
  const requiresStoredDate = dateField !== undefined && fields[dateField] !== undefined;
  const inspect = (body: unknown, isReadBack: boolean) => {
    const raw = unwrapRecord(body, key);
    if (!raw || wireId(raw.id) !== id) return undefined;
    const mismatched: string[] = [];
    const missing: string[] = [];
    const warnings: string[] = [];
    for (const [field, expected] of Object.entries(fields)) {
      if (!isReadBack && field === dateField) continue;
      const actual = options.stored ? options.stored(raw, field) : raw[field];
      const match = compareField(field, expected, actual);
      if (match === false && field === dateField && options.readBackDate && typeof expected === 'string' && typeof actual === 'string' &&
        matchesShiftedDate(expected, actual, options.readBackDate.acceptedShiftMs)) {
        warnings.push(`SWSD shifted ${field} from the requested ${expected} to ${actual}. Use YYYY-MM-DD to set only the calendar date.`);
      } else if (match === false) mismatched.push(field);
      else if (match === undefined) missing.push(field);
      else if (isDateField(field) && typeof expected === 'string' && expected.length > 10 &&
        typeof actual === 'string' && actual !== expected) {
        warnings.push(`SWSD stored ${field} as ${actual} (requested ${expected}) after timestamp precision or offset normalization.`);
      }
    }
    return { raw, identity: { id, number: wireId(raw.number) ?? receiptNumber }, mismatched, missing, warnings };
  };
  const returned = inspect(response.body, false);
  const canUseReceipt = !options.readBack && !requiresStoredDate && returned && !returned.mismatched.length && !returned.missing.length;
  let stored: ReturnType<typeof inspect>;
  if (!canUseReceipt) {
    try {
      stored = inspect(await read(), true);
    } catch {
      // A failed read cannot confirm success, but the receipt can still show a mismatch.
    }
  }
  const projection = stored ?? returned;
  if (!projection) return undefined;
  const storedMismatches = stored?.mismatched ?? [];
  const receiptMismatches = returned?.mismatched.filter(field => !stored || stored.missing.includes(field)) ?? [];
  const { raw, identity, missing, warnings } = projection;
  const evidence = { raw, identity, missing, warnings, storedMismatches, receiptMismatches, unverifiedDate: false };
  if (requiresStoredDate && (!stored || missing.includes(dateField)) && !storedMismatches.length && !receiptMismatches.length) {
    const receiptDate = returned?.raw[dateField];
    if (parseIncidentTimestamp(receiptDate)) {
      const warning = `The SWSD receipt shows ${dateField}, but the stored value is unverified: ${receiptDate}. Check SWSD before repeating the operation.`;
      return { ...evidence, raw: { ...raw, [dateField]: receiptDate }, missing: missing.filter(field => field !== dateField),
        unverifiedDate: true, warnings: [...warnings, warning] };
    }
  }
  return stored || canUseReceipt || receiptMismatches.length ? evidence : undefined;
}

type WriteEvidence = Awaited<ReturnType<typeof verifyWrite>>;
type WriteOperation = 'update' | 'creation';
type WriteIdentity = { id: number; number?: number | undefined };

function writeTarget(label: string, { id, number }: WriteIdentity) {
  return `${label} ${id}${number === undefined ? '' : ` (number ${number})`}`;
}

export function writeVerificationError(
  status: number, label: string, operation: WriteOperation, identity: WriteIdentity,
  reason: string, fields: Record<string, unknown> = {}, hint = 'Inspect the record in SWSD before repeating the operation.',
) {
  const { id, number } = identity;
  const created = operation === 'creation';
  const target = writeTarget(label, identity);
  const summary = created ? `SWSD created ${target}.` : `SWSD acknowledged the update to ${target}.`;
  return {
    ...structuredResult({ id, ...fields, ...(number === undefined ? {} : { number }),
      ...(created ? { created: true } : {}), acknowledged: true, verified: false, status }, `${summary} ${reason}\n\nHint: ${hint}`),
    isError: true as const,
  };
}

export function unverifiedWrite(
  response: SwsdMutationResult<unknown>, label: string, ids: Record<string, unknown>,
  evidence: WriteEvidence, operation: WriteOperation = 'update', knownIdentity?: WriteIdentity,
) {
  if (evidence) {
    const { storedMismatches, receiptMismatches } = evidence;
    const reasons: string[] = [];
    if (storedMismatches.length) reasons.push(`The stored ${storedMismatches.join(', ')} did not match the request.`);
    if (receiptMismatches.length) {
      const fields = receiptMismatches.join(', ');
      reasons.push(`The SWSD receipt showed a mismatch for ${fields}. Stored values for ${fields} are unverified.`);
    }
    if (reasons.length) return writeVerificationError(response.status, label, operation, evidence.identity, reasons.join(' '),
      { ...ids, mismatched_fields: [...storedMismatches, ...receiptMismatches] });
  }
  if (!evidence || evidence.missing.length) {
    const identity = evidence?.identity ?? knownIdentity;
    if (identity && operation === 'creation') {
      const { id, number } = identity;
      return acknowledgedWrite(response.status, `SWSD created ${writeTarget(label, identity)}`,
        { ...ids, id, ...(number === undefined ? {} : { number }), created: true });
    }
    return acknowledgedWrite(response.status, `${label} ${operation} accepted`, ids);
  }
  return undefined;
}

export function verifiedWriteResult(fields: Record<string, unknown>, summary: string, evidence?: WriteEvidence) {
  const warnings = evidence?.warnings ?? [];
  return warnings.length
    ? structuredResult({ ...fields, ...(evidence?.unverifiedDate && { acknowledged: true, verified: false, warning: warnings.at(-1) }), warnings },
      `${summary}\n\n${warnings.join('\n')}`)
    : structuredResult(fields, summary);
}

export function unresolvedWrite(response: SwsdMutationResult<unknown>, shape: string, action: string, fields?: Record<string, unknown>) {
  return isWriteAcknowledgement(response) ? acknowledgedWrite(response.status, action, fields)
    : toolError(`Could not parse ${shape} response from SWSD.`, 'Check SWSD before repeating the operation.');
}
