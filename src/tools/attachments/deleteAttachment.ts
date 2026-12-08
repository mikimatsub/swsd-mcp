import type { McpServer } from '@modelcontextprotocol/server';
import type { ToolContext } from '../../config/toolRegistry.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { AttachmentParentType } from '../../schemas/attachment.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { attachmentPath, parentAttachments, readAttachmentParent } from '../../swsd/recordAttachments.js';
import { SafeDeleteInput } from '../shared/safeDelete.js';
import { checkWriteMode } from '../shared/writeMode.js';
import { deletionReceiptMatches } from '../shared/writeResult.js';

export function registerDeleteAttachment(server: McpServer, ctx: ToolContext): void {
  server.registerTool('swsd_delete_attachment', {
    description:
      'DESTRUCTIVE — delete an attachment from a SWSD record. Provide object_type, the internal parent id and attachment_id. ' +
      'First preview the attachment, then ask the user to confirm and call again with confirm:true and confirm_id set to the attachment ID. ' +
      'Both calls verify that the attachment belongs to the parent. Dry-run mode previews and disabled mode blocks.',
    inputSchema: SafeDeleteInput.extend({
      object_type: AttachmentParentType.describe('SWSD parent object type.'),
      id: SafeDeleteInput.shape.id.describe('Internal ID of the SWSD parent record.'),
      attachment_id: SafeDeleteInput.shape.id.describe('Internal ID of the attachment to delete.'),
      confirm_id: SafeDeleteInput.shape.confirm_id.describe('Internal attachment ID from the preview.'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: true },
  }, async ({ object_type, id, attachment_id, confirm, confirm_id }) => {
    try {
      const request = { method: 'DELETE' as const, path: attachmentPath(attachment_id) };
      const gated = checkWriteMode(ctx, { ...request, action: `delete attachment ${attachment_id}` });
      if (gated?.isError) return gated;
      const parent = await readAttachmentParent(ctx.client, object_type, id);
      const attachment = parent && parentAttachments(parent)?.get(attachment_id);
      if (!attachment) return toolError('Could not verify that the attachment belongs to the specified parent. No DELETE request was sent.');
      const record = { ...attachment, parent: { type: object_type, id } };
      if (gated || !confirm || confirm_id !== attachment_id) {
        const hint = `Ask the user to confirm, then call again with the same parent, confirm:true and confirm_id:${attachment_id}.`;
        return structuredResult({ ...(gated ? { dry_run: true } : { confirmation_required: true }),
          would_delete: record, request, hint }, `${gated ? 'Dry run' : 'Confirmation required'} to delete attachment ${attachment_id}. ${hint}`);
      }
      const receipt = await ctx.client.delete(request.path);
      if (!deletionReceiptMatches(receipt.body, attachment_id)) {
        return toolError('SWSD returned a contradictory attachment deletion receipt.', 'Check SWSD before repeating the operation.');
      }
      return structuredResult({ deleted: true, record, request }, `Deleted attachment ${attachment_id} from ${object_type} ${id}.`);
    } catch (err) {
      return mapSwsdError(err);
    }
  });
}
