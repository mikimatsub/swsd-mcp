import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ListLookupInput } from '../../schemas/lookup.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toCategorySummary } from '../../swsd/mappers/lookup.js';
import { DIRECTORY_SEARCH_HELP, DirectorySearchPagination, listDirectory } from './listDirectory.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const CategorySummaryOutput = z.object({
  id: z.number().int(),
  name: z.string(),
  parent_id: z.number().int().optional(),
  children: z
    .array(z.object({ id: z.number().int(), name: z.string() }))
    .optional(),
  default_assignee_id: z.number().int().optional(),
});

export function registerListCategories(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_categories',
    {
      description:
        'List SWSD incident/solution categories. Returns id, name, parent_id, immediate ' +
        'children, and default_assignee_id. Categories form a hierarchy (parent_id links). ' +
        'Use this to validate category_name before swsd_create_incident or swsd_update_incident.' + DIRECTORY_SEARCH_HELP,
      inputSchema: ListLookupInput,
      outputSchema: z.object({
        categories: z.array(CategorySummaryOutput),
        pagination: DirectorySearchPagination,
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async (input) => {
      try {
        const { items, pagination } = await listDirectory(ctx.client, '/categories.json', toCategorySummary, input, {
          repeatedHeaderlessPageIsComplete: true,
        });
        return structuredResult(
          { categories: items, pagination },
          `Returned ${String(items.length)} categories (page ${String(pagination.page)}${pagination.has_more ? ', more available' : ''}).`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
