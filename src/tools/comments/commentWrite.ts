import type { SwsdClient, SwsdMutationResult } from '../../swsd/client.js';
import { findListItem } from '../../swsd/list-helper.js';
import { toCommentSummary } from '../../swsd/mappers/comment.js';
import { record, unwrapRecord, wireId } from '../../swsd/recordShape.js';
import { toolError } from '../../mcp/errors.js';
import { structuredResult } from '../../mcp/output.js';
import { unresolvedWrite } from '../shared/writeResult.js';

export async function createdCommentResult(
  client: SwsdClient, response: SwsdMutationResult<unknown>, path: string, context: string,
  isPrivate: boolean, notify: boolean, parent: Record<string, unknown>,
) {
  const id = wireId(unwrapRecord(response.body, 'comment')?.id);
  if (id === undefined) return unresolvedWrite(response, 'new-comment', 'Comment creation accepted', parent);

  const { item } = await findListItem<Record<string, unknown> & { id: number }>(client, path, 'comments', 'comment', id, value => {
    const row = record(value);
    const id = wireId(row?.id);
    return id === undefined ? null : { ...row, id };
  }).catch(() => ({ item: undefined }));
  const hint = 'Check the comment in SWSD before repeating the operation.';
  if (typeof item?.is_private !== 'boolean') {
    return toolError(`SWSD accepted comment ${id} on ${context}, but its stored privacy could not be verified.`, hint);
  }
  const visibility = item.is_private ? 'private' : 'public';
  if (item.is_private !== isPrivate) {
    const requested = isPrivate ? 'private' : 'public';
    return toolError(`Privacy mismatch: SWSD stored comment ${id} on ${context} as ${visibility}; ${requested} was requested.`, hint);
  }
  return structuredResult({ comment: toCommentSummary(item) },
    `Added ${visibility} comment ${id} on ${context}.` + (notify ? ' SWSD notification callbacks requested.' : ''));
}
