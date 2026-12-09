import type { SwsdClient, SwsdMutationResult } from '../../swsd/client.js';
import { findListItem } from '../../swsd/list-helper.js';
import { toCommentSummary } from '../../swsd/mappers/comment.js';
import { record, unwrapRecord, wireId } from '../../swsd/recordShape.js';
import { structuredResult } from '../../mcp/output.js';
import { toolError } from '../../mcp/errors.js';
import { unresolvedWrite, writeVerificationError } from '../shared/writeResult.js';

function isCommentPrivacyField(key: string) {
  const compact = key.toLowerCase().replace(/[-_\s]/g, '');
  return /^(?:is|make|set)?(?:comment)?(?:is)?(?:private|internal|public|visibility|privacy|confidential|external)(?:only)?(?:comment)?(?:flag|mode|level)?$/.test(compact) ||
    /^(?:comment)?(?:is)?(?:visibleto|hiddenfrom|showto|sharewith)(?:the)?(?:requester|customer|portal|public)$/.test(compact);
}

export function rejectCommentPrivacyAlias(input: Record<string, unknown>) {
  const nested = Object.keys(record(input.comment) ?? {}).find(isCommentPrivacyField);
  const alias = Object.keys(input).find(isCommentPrivacyField) ?? (nested === undefined ? undefined : `comment.${nested}`);
  if (alias) return toolError(`Unsupported comment privacy field ${JSON.stringify(alias)}. No comment was posted.`,
    'Use the boolean is_private field to specify visibility.');
  return undefined;
}

export async function createdCommentResult(
  client: SwsdClient, response: SwsdMutationResult<unknown>, path: string, context: string,
  isPrivate: boolean, notify: boolean, parent: Record<string, unknown>,
) {
  const receipt = unwrapRecord(response.body, 'comment');
  const id = wireId(receipt?.id);
  if (id === undefined) return unresolvedWrite(response, 'new-comment', 'Comment creation accepted', parent);

  const { item } = await findListItem<Record<string, unknown> & { id: number }>(client, path, 'comments', 'comment', id, value => {
    const row = record(value);
    const id = wireId(row?.id);
    return id === undefined ? null : { ...row, id };
  }).catch(() => ({ item: undefined }));
  const hint = 'Check the comment in SWSD before repeating the operation.';
  const ids = { ...parent, comment_id: id };
  const identity = { id, number: wireId(item?.number) ?? wireId(receipt?.number) };
  if (typeof item?.is_private !== 'boolean') {
    return writeVerificationError(response.status, 'comment', 'creation', identity,
      `Its stored privacy could not be verified on ${context}.`, ids, hint);
  }
  const visibility = item.is_private ? 'private' : 'public';
  if (item.is_private !== isPrivate) {
    const requested = isPrivate ? 'private' : 'public';
    return writeVerificationError(response.status, 'comment', 'creation', identity,
      `Privacy mismatch: SWSD stored comment ${id} on ${context} as ${visibility}; ${requested} was requested.`,
      { ...ids, mismatched_fields: ['is_private'] }, hint);
  }
  return structuredResult({ comment: toCommentSummary(item) },
    `Added ${visibility} comment ${id} on ${context}.` + (notify ? ' SWSD notification callbacks requested.' : ''));
}
