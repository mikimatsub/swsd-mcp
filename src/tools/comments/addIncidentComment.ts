import type { McpServer } from '@modelcontextprotocol/server';
import { AddIncidentCommentInput } from '../../schemas/comment.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { createdCommentResult, rejectCommentPrivacyAlias } from './commentWrite.js';
import { resolveIncidentRef } from '../../utils/idResolver.js';
import { checkWriteMode } from '../shared/writeMode.js';
import type { ToolContext } from '../../config/toolRegistry.js';

export function registerAddIncidentComment(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_add_incident_comment',
    {
      description:
        'Add a comment to a SWSD incident. Set `is_private: true` to make the comment ' +
        'internal-only (default false = visible to the requester). To edit a comment ' +
        'after posting, use `swsd_update_comment`. WRITE — does not retry on transient failure.',
      inputSchema: AddIncidentCommentInput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: false },
    },
    async ({ incident_id, body, is_private, notify, ...extra }) => {
      const privacyError = rejectCommentPrivacyAlias(extra);
      if (privacyError) return privacyError;
      try {
        const { id: resolvedIncidentId } = await resolveIncidentRef(incident_id, ctx.client);
        const payload = { comment: { body, is_private } };
        const path = `/incidents/${String(resolvedIncidentId)}/comments.json`;
        const gated = checkWriteMode(ctx, {
          method: 'POST',
          path: notify ? `${path}?add_callbacks=true` : path,
          body: payload,
          action: `add comment to incident ${String(resolvedIncidentId)}`,
        });
        if (gated) return gated;
        const response = notify
          ? await ctx.client.rawRequest(path, {
            method: 'POST', query: { add_callbacks: true }, body: payload,
          })
          : await ctx.client.post<unknown>(path, payload);
        return await createdCommentResult(ctx.client, response, path, `incident ${resolvedIncidentId}`, is_private, notify,
          { incident_id: resolvedIncidentId });
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
