import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ToolContext } from '../../config/toolRegistry.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { record, unwrapRecord, wireId } from '../../swsd/recordShape.js';
import { InputError, resolveIncidentRef } from '../../utils/idResolver.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { writeVerificationError } from '../shared/writeResult.js';
import {
  incidentPath, readIncidentForMerge, requireUnchangedFields, verifyIncidentWrite, withIncidentMerge,
} from './incidentMutation.js';

const Value = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const DETAIL_LIMIT = 25;
const COLLECTION_LIMIT = 1_000;
const Numbers = z.array(Value).min(1).max(DETAIL_LIMIT);
const Input = z.strictObject({
  incident_id: Value.describe('Target incident internal ID or display number.'),
  problem_number: Value.optional().describe('Problem display number. An incident can link to one problem.'),
  change_numbers: Numbers.optional().describe('Change display numbers to add. Writes can verify at most 25 retained and added links across the requested problem, change and incident lists.'),
  related_incident_numbers: Numbers.optional().describe('Other incident display numbers to add. Shares the 25-link verification limit for requested numbered lists.'),
  hardware_ids: z.array(Value).min(1).max(100).optional().describe('Hardware internal IDs to add. The merged hardware list can contain at most 1,000 links.'),
});

const relations = {
  problems: { root: 'problem', field: 'problem_number' },
  changes: { root: 'change', field: 'change_numbers' },
  incidents: { root: 'incident', field: 'related_incident_numbers' },
  assets: { root: 'hardware', field: 'hardware_ids' },
} as const;
type Relation = keyof typeof relations;
type LinkEntry = { id: number } | { number: number };
type LinkIdentities = { byId: Map<number, number>; byNumber: Map<number, number> };

function hardwareId(row: Record<string, unknown>): number | undefined {
  const id = wireId(row.id);
  if (!id || typeof row.href !== 'string') return undefined;
  try {
    const path = new URL(row.href, 'https://swsd.invalid/').pathname;
    return new RegExp(`^/hardwares/${id}(?:\\.json)?/?$`).test(path) ? id : undefined;
  } catch {
    return undefined;
  }
}

function relationReader(ctx: ToolContext) {
  let reads = 0;
  return async (key: Relation, value: unknown, prior?: LinkIdentities) => {
    if (!Array.isArray(value) || value.length > COLLECTION_LIMIT) {
      throw new InputError(`SWSD did not return a complete, readable ${key} list.`);
    }
    const byId = new Map(prior?.byId);
    const byNumber = new Map(prior?.byNumber);
    // A cached detail response can deduplicate GETs within this snapshot.
    // An inline number must still be checked for conflicting identity.
    const hydrated = new Map<number, number>();
    const result = new Set<number>();
    for (const entry of value) {
      const row = record(entry);
      const id = wireId(row?.id);
      if (row && Object.hasOwn(row, 'id') && id === undefined) {
        throw new InputError(`SWSD returned an invalid existing link ID in ${key}.`);
      }
      let number = row && (key === 'assets' ? hardwareId(row) : wireId(row.number));
      if (!number && row && key !== 'assets') {
        if (!id) throw new InputError(`SWSD returned an invalid existing link in ${key}.`);
        number = hydrated.get(id);
        if (!number) {
          if (++reads > DETAIL_LIMIT) throw new InputError('Link verification exceeded the 25-detail-read limit for this incident snapshot.');
          const { body } = await ctx.client.get<unknown>(`/${key}/${id}.json`);
          const child = unwrapRecord(body, relations[key].root);
          number = wireId(child?.number);
          if (wireId(child?.id) !== id || !number) {
            throw new InputError(`Could not verify the display number of an existing link in ${key}.`);
          }
          hydrated.set(id, number);
        }
      }
      if (!number) throw new InputError(`SWSD returned an invalid or ambiguous existing link in ${key}.`);
      if (key !== 'assets' && id !== undefined) {
        if ((byId.has(id) && byId.get(id) !== number) || (byNumber.has(number) && byNumber.get(number) !== id)) {
          throw new InputError(`SWSD returned conflicting link identities in ${key}.`);
        }
        byId.set(id, number);
        byNumber.set(number, id);
      }
      result.add(number);
    }
    return { values: result, identities: { byId, byNumber } };
  };
}

export function registerLinkRecordsToIncident(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_link_records_to_incident',
    {
      description: 'Add a problem, changes, related incidents or hardware to an incident while preserving existing links. Supply at least one collection. A different existing problem blocks the edit. Supports write-mode dry run. WRITE.',
      inputSchema: Input,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async input => {
      try {
        if (ctx.env.SWSD_WRITE_MODE === 'disabled') {
          return checkWriteMode(ctx, { method: 'PUT', path: incidentPath(input.incident_id), action: 'link records to incident' })!;
        }
        const keys = (Object.keys(relations) as Relation[]).filter(key => input[relations[key].field] !== undefined);
        if (!keys.length) return toolError('Supply a problem, changes, related incidents or hardware to link.');
        const { id } = await resolveIncidentRef(input.incident_id, ctx.client);
        const path = incidentPath(id);
        return await withIncidentMerge(ctx, id, async () => {
          const before = await readIncidentForMerge(ctx, id);
          const readLinks = relationReader(ctx);
          const added: Record<string, number[]> = {};
          const already_linked: Record<string, number[]> = {};
          const payload: Partial<Record<Relation, LinkEntry[]>> = {};
          const expected = new Map<Relation, { values: Set<number>; identities: LinkIdentities }>();
          let verificationReads = 0;

          for (const key of keys) {
            const field = relations[key].field;
            const value = input[field];
            const requested = new Set(Array.isArray(value) ? value : [value!]);
            if (key === 'incidents') {
              const target = wireId(before.number);
              if (!target) throw new InputError('Could not verify the target incident number for related links.');
              if (requested.has(target)) throw new InputError('An incident cannot be linked to itself.');
            }
            const { values: existing, identities } = await readLinks(key, before[key]);
            if (key === 'problems' && [...existing].some(number => !requested.has(number))) {
              throw new InputError('The incident already has a different problem or an ambiguous problem link.');
            }

            added[field] = [...requested].filter(number => !existing.has(number));
            already_linked[field] = [...requested].filter(number => existing.has(number));
            const merged = new Set([...existing, ...added[field]]);
            if (merged.size > COLLECTION_LIMIT) throw new InputError('The merged link collection exceeds the 1,000-link limit.');
            if (key !== 'assets') verificationReads += merged.size;
            expected.set(key, { values: merged, identities });
            if (added[field].length) {
              payload[key] = [...merged].map(value => key === 'assets' ? { id: value } : { number: value });
            }
          }

          const result = { incident_id: id, added, already_linked };
          if (!Object.keys(payload).length) return structuredResult(result, `Incident ${id} already has the requested links.`);
          if (verificationReads > DETAIL_LIMIT) {
            throw new InputError('Requested problem, change and incident lists exceed the combined 25-link verification limit. Include existing links when counting.');
          }
          const body = { incident: payload };
          const gated = checkWriteMode(ctx, { method: 'PUT', path, body, action: `link records to incident ${id}` });
          if (gated) return gated;
          await requireUnchangedFields(ctx, before, keys);
          const response = await ctx.client.put<unknown>(path, body);
          const verified = await verifyIncidentWrite(ctx, id, response.body, async detail => {
            const readVerification = relationReader(ctx);
            for (const [key, { values, identities }] of expected) {
              const { values: actual } = await readVerification(key, detail[key], identities);
              if (actual.size !== values.size || [...values].some(value => !actual.has(value))) return false;
            }
            return true;
          });
          if (!verified) return writeVerificationError(response.status, 'incident', 'update', before,
            'Link update sent, outcome unverified.', { incident_id: id });
          return structuredResult(result, `Linked records to incident ${id} and verified the retained links.`);
        });
      } catch (error) {
        return mapSwsdError(error);
      }
    },
  );
}
