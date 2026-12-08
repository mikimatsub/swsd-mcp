import { validateListFilters } from '../../schemas/listFilters.js';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { SearchSolutionsInput } from '../../schemas/solution.js';
import { PaginationOutput } from '../../schemas/output.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toSolutionSummary } from '../../swsd/mappers/solution.js';
import { record } from '../../swsd/recordShape.js';
import { InputError } from '../../utils/idResolver.js';
import { hydrateFilterRecord } from '../../utils/verifiedFilterRecord.js';
import { foldLabel, hasRecordSearchFields, matchesRecordText, readFilteredPage, verifyRecordText } from '../shared/filteredList.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const SolutionSummaryOutput = z.object({
  id: z.number().int(),
  number: z.number().int().optional(),
  name: z.string(),
  state: z.string().optional(),
  category: z.string().optional(),
  excerpt: z.string().optional(),
  requester_email: z.string().optional(),
  updated_at: z.string().optional(),
  href: z
    .string()
    .optional()
    .describe('Relative API path to the solution (e.g. /solutions/1234.json).'),
});

export function registerSearchSolutions(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_search_solutions',
    {
      description:
        'Search SWSD knowledge-base solution articles. Pass `query` for free-text ' +
        'search across titles and descriptions; pass `category` to filter to a ' +
        'category name. Returns compact summaries with truncated excerpts (240 chars). ' +
        'Filters are applied on each fetched page. Use swsd_get_solution for the full HTML body.',
      inputSchema: validateListFilters(SearchSolutionsInput),
      outputSchema: z.object({
        solutions: z.array(SolutionSummaryOutput),
        pagination: PaginationOutput,
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async (input) => {
      try {
        const query = input.query?.trim();
        const category = input.category?.trim() && foldLabel(input.category);
        const match = !query && !category ? undefined : async (row: Record<string, unknown>, id: number) => {
          const matchesText = !query || matchesRecordText(row, query);
          const needsText = !matchesText && !hasRecordSearchFields(row);
          if (!needsText && !matchesText) return false;
          const categoryName = () => typeof row.category === 'string' ? row.category : record(row.category)?.name;
          if (needsText || (category && row.category !== null && typeof categoryName() !== 'string')) {
            await hydrateFilterRecord(ctx.client, row, id, { collection: 'solutions', key: 'solution' }, { layout: 'long' });
          }
          if (query && !verifyRecordText(row, query)) return false;
          if (!category) return true;
          if (row.category === null) return false;
          const name = categoryName();
          if (typeof name !== 'string') throw new InputError('SWSD omitted the category needed to verify the solution filter.');
          return foldLabel(name) === category;
        };
        const { items: solutions, pagination, coverage } = await readFilteredPage(ctx.client,
          { path: '/solutions.json', key: 'solution', map: toSolutionSummary }, input, match);
        return structuredResult(
          { solutions, pagination: PaginationOutput.parse({ ...pagination, total: pagination.matched_total ?? undefined }) },
          `Returned ${solutions.length} ${match ? 'matching ' : ''}solutions on candidate page ${pagination.page}.` + coverage,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
