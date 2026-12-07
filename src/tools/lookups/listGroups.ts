import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ListLookupInput } from '../../schemas/lookup.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toGroupSummary } from '../../swsd/mappers/lookup.js';
import { DIRECTORY_SEARCH_HELP, DirectorySearchPagination, listDirectory } from './listDirectory.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const GroupSummaryOutput = z.object({
  id: z.number().int(),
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
        'List SWSD groups (assignment teams). Returns id, name, description, disabled, ' +
        'member_count. Useful for understanding team structure when triaging tickets.' + DIRECTORY_SEARCH_HELP,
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
