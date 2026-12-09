import type { McpServer } from '@modelcontextprotocol/server';
import { AddRecordCommentInput } from '../../schemas/recordCommentsTasks.js';
import { toolError } from '../../mcp/errors.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { createdCommentResult, rejectCommentPrivacyAlias } from './commentWrite.js';
import { checkWriteMode } from '../shared/writeMode.js';
import type { ToolContext } from '../../config/toolRegistry.js';

export function registerAddRecordComment(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_add_record_comment',
    {
      description:
        'Add a public comment to a SWSD problem, change, or release. SWSD stores these comments publicly. ' +
        'Private comments are supported by swsd_add_incident_comment for incidents. ' +
        'WRITE — does not retry on transient failure.',
      inputSchema: AddRecordCommentInput,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: false },
    },
    async ({ record_type, record_id, body, is_private, notify, ...extra }) => {
      const privacyError = rejectCommentPrivacyAlias(extra);
      if (privacyError) return privacyError;
      try {
        if (is_private) {
          return toolError('SWSD stores comments on problems, changes, and releases publicly. No comment was posted.',
            'Use swsd_add_incident_comment for a private comment on an incident.');
        }
        const payload = { comment: { body, is_private } };
        const path = `/${record_type}/${String(record_id)}/comments.json`;
        const gated = checkWriteMode(ctx, {
          method: 'POST',
          path: notify ? `${path}?add_callbacks=true` : path,
          body: payload,
          action: `add comment to ${record_type} record ${String(record_id)}`,
        });
        if (gated) return gated;
        const response = notify
          ? await ctx.client.rawRequest(path, {
            method: 'POST', query: { add_callbacks: true }, body: payload,
          })
          : await ctx.client.post<unknown>(path, payload);
        return await createdCommentResult(ctx.client, response, path, `${record_type} record ${record_id}`, is_private, notify, { record_type, record_id });
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
