import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ListLookupInput } from '../../schemas/lookup.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toRoleSummary } from '../../swsd/mappers/lookup.js';
import { DirectorySearchPagination, listDirectory, rankDirectoryName, RANKED_DIRECTORY_SEARCH_HELP } from './listDirectory.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const RoleSummaryOutput = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().optional(),
});

export function registerListRoles(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_roles',
    {
      description:
        'List SWSD roles (permission profiles). Returns id, name, description. Useful for ' +
        'understanding what users can do in SWSD when triaging permission-related tickets.' + RANKED_DIRECTORY_SEARCH_HELP,
      inputSchema: ListLookupInput,
      outputSchema: z.object({
        roles: z.array(RoleSummaryOutput),
        pagination: DirectorySearchPagination,
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async (input) => {
      try {
        const query = input.query?.trim();
        const { items, pagination } = await listDirectory(ctx.client, '/roles.json', toRoleSummary, input,
          { mayIgnorePage: true, shortUnpaged: true, rank: query ? rankDirectoryName(query) : undefined });
        return structuredResult(
          { roles: items, pagination },
          `Returned ${String(items.length)} roles (page ${String(pagination.page)}${pagination.has_more ? ', more available' : ''}).`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
