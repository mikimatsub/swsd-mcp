import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  ListTimeTracksInput,
  LogTimeInput,
  UpdateTimeTrackInput,
} from '../../schemas/timeTrack.js';
import { PaginationOutput } from '../../schemas/output.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { fetchAndMap, findListItem } from '../../swsd/list-helper.js';
import { buildTimeTrackPayload, timeTrackRecord, toTimeTrack } from '../../swsd/mappers/timeTrack.js';
import { registerSafeSubresourceDelete } from '../shared/safeDelete.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { mutationRecord, readWriteDetail, unresolvedWrite, unverifiedUpdate, verifyUpdate } from '../shared/writeResult.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const TimeTrackOutput = z.object({
  id: z.number().int(),
  name: z.string(),
  minutes_parsed: z.number().int().optional(),
  creator: z
    .object({
      id: z.number().int().optional(),
      name: z.string().optional(),
      email: z.string().optional(),
    })
    .optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});

function collectionPath(objectType: string, id: number): string {
  return `/${objectType}/${String(id)}/time_tracks.json`;
}

function itemPath(objectType: string, id: number, timeTrackId: number): string {
  return `/${objectType}/${String(id)}/time_tracks/${String(timeTrackId)}.json`;
}

export function registerListTimeTracks(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_time_tracks',
    {
      description:
        'List SWSD time entries for an incident, problem, change, or release. ' +
        'Use this before adding/updating time when you need existing work-log context.',
      inputSchema: ListTimeTracksInput,
      outputSchema: z
        .object({
          time_tracks: z.array(TimeTrackOutput),
          pagination: PaginationOutput,
        }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async ({ object_type, id, page, per_page }) => {
      try {
        const { items: timeTracks, pagination } = await fetchAndMap(
          ctx.client,
          collectionPath(object_type, id),
          toTimeTrack,
          { page, per_page },
        );
        return structuredResult(
          { time_tracks: timeTracks, pagination },
          `Returned ${String(timeTracks.length)} time entries for ${object_type} ${String(id)}.`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}

export function registerLogTime(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_log_time',
    {
      description:
        'Log time against a SWSD incident, problem, change, or release. Required: object_type, id, name, minutes_parsed. ' +
        'WRITE — honors SWSD_WRITE_MODE and does not retry on transient failure.',
      inputSchema: LogTimeInput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: false },
    },
    async ({ object_type, id, name, minutes_parsed }) => {
      try {
        const path = collectionPath(object_type, id);
        const payload = buildTimeTrackPayload({ name, minutes_parsed });
        const gated = checkWriteMode(ctx, {
          method: 'POST',
          path,
          body: payload,
          action: `log time on ${object_type} ${String(id)}`,
        });
        if (gated) return gated;

        const response = await ctx.client.post(path, payload);
        const timeTrack = await mutationRecord(response, 'time_track', toTimeTrack);
        if (!timeTrack) return unresolvedWrite(response, 'created time-track', 'Time entry creation accepted', { object_type, id });
        return structuredResult(
          { time_track: timeTrack },
          `Logged ${String(timeTrack.minutes_parsed ?? minutes_parsed)} minutes on ${object_type} ${String(id)}.`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}

export function registerUpdateTimeTrack(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_update_time_track',
    {
      description:
        'Update an existing SWSD time entry on an incident, problem, change, or release. ' +
        'Pass name and/or minutes_parsed. WRITE — honors SWSD_WRITE_MODE and does not retry on transient failure.',
      inputSchema: UpdateTimeTrackInput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: false },
    },
    async ({ object_type, id, time_track_id, name, minutes_parsed }) => {
      try {
        if (name === undefined && minutes_parsed === undefined) {
          return toolError('No update fields were provided.', 'Pass name and/or minutes_parsed.');
        }

        const path = itemPath(object_type, id, time_track_id);
        const payload = buildTimeTrackPayload({ name, minutes_parsed });
        const gated = checkWriteMode(ctx, {
          method: 'PUT',
          path,
          body: payload,
          action: `update time entry ${String(time_track_id)} on ${object_type} ${String(id)}`,
        });
        if (gated) return gated;

        const response = await ctx.client.put(path, payload);
        const verify = await verifyUpdate(response, 'time_track', time_track_id, payload.time_track, async () => {
          try {
            const current = timeTrackRecord(await readWriteDetail(ctx.client, path));
            if (current?.id === time_track_id && Object.keys(payload.time_track).some(field => current[field] !== undefined)) {
              return current;
            }
          } catch {
            // Some parents only expose the collection GET.
          }
          return (await findListItem(ctx.client, collectionPath(object_type, id),
            'time_tracks', 'time_track', time_track_id, timeTrackRecord)).item;
        }, { stored: (raw, field) => field === 'minutes_parsed' ? timeTrackRecord(raw)?.minutes_parsed : raw[field] });
        const unverified = unverifiedUpdate(response, 'Time entry', { object_type, id, time_track_id }, verify);
        if (unverified) return unverified;
        const timeTrack = toTimeTrack(verify!.raw)!;
        return structuredResult(
          { time_track: { ...timeTrack, minutes: timeTrack.minutes_parsed } },
          `Updated time entry ${String(timeTrack.id)} on ${object_type} ${String(id)}.`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}

export function registerDeleteTimeTrack(server: McpServer, ctx: ToolContext): void {
  registerSafeSubresourceDelete(server, ctx, {
    kind: 'time track',
    toolName: 'swsd_delete_time_track',
    collection: 'time_tracks',
    idField: 'time_track_id',
    envelopeKey: 'time_track',
    summarize: (raw) => {
      const track = toTimeTrack(raw);
      if (!track) return null;
      return {
        id: track.id,
        name: track.name,
        minutes: track.minutes_parsed ?? null,
        creator_email: track.creator?.email ?? null,
      };
    },
  });
}
