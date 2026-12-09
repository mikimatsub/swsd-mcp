import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ListLookupInput } from '../../schemas/lookup.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toGroupSummary } from '../../swsd/mappers/lookup.js';
import { DirectorySearchPagination, listDirectory, rankDirectoryName, RANKED_DIRECTORY_SEARCH_HELP } from './listDirectory.js';
import type { ToolContext } from '../../config/toolRegistry.js';

export const GroupSummaryOutput = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().optional(),
  disabled: z.boolean(),
  member_count: z.number().int().optional(),
});
export const GroupIdentityOutput = GroupSummaryOutput.extend({
  is_user: z.boolean().optional().describe('True for a user-backed assignment group, false for a team.'),
  user_id: z.number().int().optional().describe('User ID when SWSD provides it separately from the group ID.'),
});
export const GroupResultFormat = z.enum(['identity']).optional().describe('Opt in to assignment group type and separate user ID when supplied.');
const Output = z.object({ groups: z.array(GroupSummaryOutput), pagination: DirectorySearchPagination });

export function registerListGroups(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_groups',
    {
      description:
        'List SWSD assignment groups, including teams and personal groups. Returns the group id, name, description, ' +
        'disabled and member_count when available. Use result_format=identity for group type and separate user ID.' + RANKED_DIRECTORY_SEARCH_HELP,
      inputSchema: ListLookupInput.extend({ result_format: GroupResultFormat }),
      outputSchema: z.union([Output, Output.extend({ groups: z.array(GroupIdentityOutput) })]),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async (input) => {
      try {
        const query = input.query?.trim();
        const { items, pagination } = await listDirectory(ctx.client, '/groups.json', toGroupSummary, input,
          { rank: query ? rankDirectoryName(query) : undefined });
        return structuredResult(
          { groups: input.result_format === 'identity' ? items : items.map(item => GroupSummaryOutput.parse(item)), pagination },
          `Returned ${String(items.length)} groups (page ${String(pagination.page)}${pagination.has_more ? ', more available' : ''}).`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
