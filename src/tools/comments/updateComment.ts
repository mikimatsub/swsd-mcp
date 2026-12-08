import type { McpServer } from '@modelcontextprotocol/server';
import { UpdateCommentInput } from '../../schemas/comment.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toCommentSummary } from '../../swsd/mappers/comment.js';
import { findListItem } from '../../swsd/list-helper.js';
import { resolveIncidentRef } from '../../utils/idResolver.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { record, wireId } from '../../swsd/recordShape.js';
import { unverifiedUpdate, verifyUpdate } from '../shared/writeResult.js';
import type { ToolContext } from '../../config/toolRegistry.js';

export function registerUpdateComment(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_update_comment',
    {
      description:
        'Update the body of an existing SWSD incident comment. Pass `incident_id`, ' +
        '`comment_id`, and the new `body`. The is_private flag cannot be changed by ' +
        'this tool — to change visibility, delete and re-create. ' +
        'WRITE — does not retry on transient failure.',
      inputSchema: UpdateCommentInput,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: false },
    },
    async ({ incident_id, comment_id, body }) => {
      try {
        const { id: resolvedIncidentId } = await resolveIncidentRef(incident_id, ctx.client);
        const payload = { comment: { body } };
        const path = `/incidents/${String(resolvedIncidentId)}/comments/${String(comment_id)}.json`;
        const gated = checkWriteMode(ctx, {
          method: 'PUT',
          path,
          body: payload,
          action: `update comment ${String(comment_id)} on incident ${String(resolvedIncidentId)}`,
        });
        if (gated) return gated;
        const response = await ctx.client.put(path, payload);
        const verify = await verifyUpdate(response, 'comment', comment_id, payload.comment, async () => {
          const found = await findListItem(ctx.client, `/incidents/${resolvedIncidentId}/comments.json`,
            'comments', 'comment', comment_id, value => {
              const raw = record(value);
              const id = wireId(raw?.id);
              return id === undefined ? null : { ...raw, id };
            });
          return found.item;
        });
        const unverified = unverifiedUpdate(response, 'Comment', { incident_id: resolvedIncidentId, comment_id }, verify);
        if (unverified) return unverified;
        const comment = toCommentSummary(verify!.raw);
        return structuredResult(
          { comment },
          `Updated comment ${String(comment_id)} on incident ${String(resolvedIncidentId)}.`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
