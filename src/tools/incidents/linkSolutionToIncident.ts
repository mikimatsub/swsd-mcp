import type { McpServer } from '@modelcontextprotocol/server';
import type { ToolContext } from '../../config/toolRegistry.js';
import { LinkSolutionToIncidentInput } from '../../schemas/incident.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { buildIncidentWritePayload } from '../../swsd/mappers/incident.js';
import { record, wireId } from '../../swsd/recordShape.js';
import { InputError, resolveIncidentRef, resolveSolutionRef } from '../../utils/idResolver.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { writeVerificationError } from '../shared/writeResult.js';
import {
  incidentPath, readIncidentForMerge, requireUnchangedFields, verifyIncidentWrite, withIncidentMerge,
} from './incidentMutation.js';

const SOLUTION_LIMIT = 1_000;

function extractExistingSolutionIds(value: unknown): Set<number> {
  if (!Array.isArray(value) || value.length > SOLUTION_LIMIT) {
    throw new InputError('SWSD did not return a complete, readable solution list.');
  }
  const ids = new Set<number>();
  for (const entry of value) {
    const id = wireId(record(entry)?.id);
    if (!id) throw new InputError('SWSD returned an invalid existing solution link.');
    ids.add(id);
  }
  return ids;
}

export function registerLinkSolutionToIncident(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_link_solution_to_incident',
    {
      description:
        'Attach a knowledge-base solution to an incident while preserving existing solutions. ' +
        'If the solution is already linked, returns success without modifying the record. WRITE.',
      inputSchema: LinkSolutionToIncidentInput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async ({ incident_id, solution_id }) => {
      try {
        if (ctx.env.SWSD_WRITE_MODE === 'disabled') {
          return checkWriteMode(ctx, { method: 'PUT', path: incidentPath(incident_id), action: 'link solution to incident' })!;
        }
        const [{ id }, { id: solution }] = await Promise.all([
          resolveIncidentRef(incident_id, ctx.client),
          resolveSolutionRef(solution_id, ctx.client),
        ]);
        const path = incidentPath(id);
        return await withIncidentMerge(ctx, id, async () => {
          const detail = await readIncidentForMerge(ctx, id);
          const existing = extractExistingSolutionIds(detail.solutions);
          if (existing.has(solution)) return structuredResult(
            { incident: detail, already_linked: true },
            `Solution ${solution} is already linked to incident ${id}.`,
          );

          const merged = [...existing, solution];
          if (merged.length > SOLUTION_LIMIT) throw new InputError('The merged solution list exceeds the 1,000-link verification limit.');
          const payload = buildIncidentWritePayload({ solution_ids: merged });
          const gated = checkWriteMode(ctx, { method: 'PUT', path, body: payload, action: `link solution ${solution} to incident ${id}` });
          if (gated) return gated;
          await requireUnchangedFields(ctx, detail, ['solutions']);
          const { body, status } = await ctx.client.put<unknown>(path, payload);
          const updated = await verifyIncidentWrite(ctx, id, body, current => {
            const actual = extractExistingSolutionIds(current.solutions);
            return actual.size === merged.length && merged.every(existingId => actual.has(existingId));
          });
          if (!updated) return writeVerificationError(status, 'incident', 'update', detail,
            'Solution link sent, outcome unverified.', { incident_id: id, solution_id: solution });
          return structuredResult({ incident: updated }, `Linked solution ${solution} to incident ${id}.`);
        });
      } catch (error) {
        return mapSwsdError(error);
      }
    },
  );
}
