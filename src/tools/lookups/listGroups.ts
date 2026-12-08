import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ListLookupInput } from '../../schemas/lookup.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toGroupSummary } from '../../swsd/mappers/lookup.js';
import { DIRECTORY_SEARCH_HELP, DirectorySearchPagination, listDirectory } from './listDirectory.js';
import type { ToolContext } from '../../config/toolRegistry.js';

export const GroupSummaryOutput = z.object({
  id: z.number().int(),
  is_user: z.boolean().optional().describe('True for a user-backed assignment group, false for a team.'),
  user_id: z.number().int().optional().describe('User ID when SWSD provides it separately from the group ID.'),
  name: z.string(),
  description: z.string().optional(),
  disabled: z.boolean(),
  member_count: z.number().int().optional(),
});

export function registerListGroups(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_groups',
    {
      description:
        'List SWSD assignment groups, including teams and personal groups. Returns the group id, name, description, ' +
        'disabled, is_user, and member_count when available.' + DIRECTORY_SEARCH_HELP,
      inputSchema: ListLookupInput,
      outputSchema: z.object({
        groups: z.array(GroupSummaryOutput),
        pagination: DirectorySearchPagination,
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async (input) => {
      try {
        const { items, pagination } = await listDirectory(ctx.client, '/groups.json', toGroupSummary, input);
        return structuredResult(
          { groups: items, pagination },
          `Returned ${String(items.length)} groups (page ${String(pagination.page)}${pagination.has_more ? ', more available' : ''}).`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
