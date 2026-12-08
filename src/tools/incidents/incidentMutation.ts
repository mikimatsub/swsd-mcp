import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ToolContext } from '../../config/toolRegistry.js';
import { EmailInput } from '../../schemas/limits.js';
import { toIncidentDetail, type IncidentWriteFields } from '../../swsd/mappers/incident.js';
import { normalizedEmail, record, unwrapRecord, wireId } from '../../swsd/recordShape.js';
import type { IncidentDetail } from '../../swsd/types.js';
import { InputError } from '../../utils/idResolver.js';
import { mutationRecord } from '../shared/writeResult.js';
import type { SwsdMutationResult } from '../../swsd/client.js';

const pending = new Map<string, Promise<void>>();

/** Serialize read/modify/write requests for the same connection identity and ticket. */
export async function withIncidentMerge<T>(ctx: ToolContext, id: number, run: () => Promise<T>): Promise<T> {
  const key = createHash('sha256').update(JSON.stringify([ctx.env.SWSD_BASE_URL?.replace(/\/+$/, ''), ctx.token, id])).digest('hex');
  const previous = pending.get(key);
  let release!: () => void;
  const completion = new Promise<void>(resolve => { release = resolve; });
  pending.set(key, completion);
  try {
    await previous;
    return await run();
  } finally {
    release();
    if (pending.get(key) === completion) pending.delete(key);
  }
}

export function incidentPath(id: number) {
  return `/incidents/${id}.json`;
}

export function incidentSnapshot(value: unknown, expectedId?: number): IncidentDetail | null {
  const raw = unwrapRecord(value, 'incident');
  const id = wireId(raw?.id);
  return id && (expectedId === undefined || id === expectedId) ? toIncidentDetail(raw) : null;
}

export async function readIncidentForMerge(ctx: ToolContext, id: number) {
  const { body } = await ctx.client.get<unknown>(incidentPath(id), { layout: 'long' });
  const detail = incidentSnapshot(body, id);
  if (!detail) throw new InputError('Could not verify the target incident before updating it.');
  return detail;
}

export async function requireUnchangedFields(
  ctx: ToolContext, before: IncidentDetail, keys: readonly string[],
) {
  const latest = await readIncidentForMerge(ctx, before.id);
  if (keys.some(key => !isDeepStrictEqual(before[key], latest[key]))) {
    throw new InputError('Incident changed while preparing the update. Review the latest incident and try again.');
  }
}

/** Check the mutation projection, then use at most one readback to verify the reported outcome. */
export async function verifyIncidentWrite(
  ctx: ToolContext, id: number, value: unknown, matches: (detail: IncidentDetail) => boolean | Promise<boolean>,
) {
  const response = incidentSnapshot(value, id);
  if (response) {
    try {
      if (await matches(response)) return response;
    } catch {
      // A partial write response can omit fields required for verification.
    }
  }
  try {
    const current = await readIncidentForMerge(ctx, id);
    return await matches(current) ? current : null;
  } catch {
    return null;
  }
}

export async function readUpdatedIncident(ctx: ToolContext, id: number, response: SwsdMutationResult<unknown>) {
  return mutationRecord(response, 'incident', toIncidentDetail,
    { client: ctx.client, id, path: incidentPath(id), query: { layout: 'long' } });
}

export function validateIncidentEdit(fields: IncidentWriteFields, create = false) {
  if (fields.group_name !== undefined &&
    ((!fields.group_name.trim() && fields.group_name !== '') || (create && fields.group_name === ''))) {
    throw new InputError('Supply the full Group Assignment name. An empty name is only valid when clearing an existing queue.');
  }
  if (fields.subcategory_name !== undefined && (!fields.subcategory_name.trim() || !fields.category_name?.trim())) {
    throw new InputError('Supply both a nonblank category_name and subcategory_name in the same call.');
  }
}

// Accept one bare address or one name-addr. Commas and comment/group syntax
// outside a quoted display name can conceal additional recipients.
const NAMED_MAILBOX = /^(?:"(?:[^"\\\r\n]|\\[^\r\n])*"|[^<>,;:@()[\]"\\\r\n]+)\s*<([^<>]+)>$/u;

function addresses(value: unknown): Map<string, string> | undefined {
  if (!Array.isArray(value) || value.length > 2_000) return undefined;
  const result = new Map<string, string>();
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.length > 1_000) return undefined;
    const address = (NAMED_MAILBOX.exec(entry.trim())?.[1] ?? entry).trim();
    if (!EmailInput.safeParse(address).success) return undefined;
    const key = address.toLowerCase();
    if (!result.has(key)) result.set(key, address);
  }
  return result;
}

export function ccEdits(additions: string[] = [], removals: string[] = []) {
  const add = new Map(additions.map(address => [address.toLowerCase(), address]));
  const remove = new Set(removals.map(address => address.toLowerCase()));
  if ([...remove].some(address => add.has(address))) {
    throw new InputError('An email address cannot be in both cc and cc_remove.');
  }
  if (!add.size && !remove.size) return undefined;
  return (value: unknown) => {
    const current = addresses(value);
    if (!current) throw new InputError('SWSD did not return a complete, readable CC list. Review the ticket in SWSD.');
    let changed = false;
    for (const address of remove) changed = current.delete(address) || changed;
    for (const [key, address] of add) {
      if (!current.has(key)) {
        current.set(key, address);
        changed = true;
      }
    }
    if (current.size > 2_000) throw new InputError('The merged CC list exceeds the 2,000-address verification limit.');
    return { changed, recipients: [...current.values()] };
  };
}

export function incidentEditVerifier(fields: IncidentWriteFields, checkAssignee = false) {
  const { group_name, category_name, subcategory_name, requester_email, assignee_email, cc } = fields;
  if (group_name === undefined && subcategory_name === undefined && requester_email === undefined && cc === undefined &&
    !(checkAssignee && assignee_email)) {
    return undefined;
  }
  const expectedCC = cc ? addresses(cc) : undefined;
  return (detail: IncidentDetail) => {
    const group = record(detail.group_assignee);
    if (group_name !== undefined && (group_name === ''
      ? detail.group_assignee !== null && group?.name !== ''
      : group?.name !== group_name)) return false;
    if (subcategory_name !== undefined && (record(detail.category)?.name !== category_name ||
      (record(detail.subcategory)?.name ?? record(detail.sub_category)?.name) !== subcategory_name)) return false;
    if (requester_email && normalizedEmail(record(detail.requester)?.email) !== normalizedEmail(requester_email)) return false;
    if (checkAssignee && assignee_email) {
      const assignee = record(detail.assignee);
      if (assignee?.is_user === false || assignee?.is_user === 'false' ||
        normalizedEmail(assignee?.email) !== normalizedEmail(assignee_email)) return false;
    }
    if (expectedCC) {
      const current = addresses(detail.cc);
      if (!current || current.size !== expectedCC.size || [...expectedCC.keys()].some(email => !current.has(email))) return false;
    }
    return true;
  };
}
