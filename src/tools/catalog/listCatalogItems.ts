import { validateListFilters } from '../../schemas/listFilters.js';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ListCatalogItemsInput } from '../../schemas/catalogItem.js';
import { PaginationWithScopeOutput } from '../../schemas/output.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { record } from '../../swsd/recordShape.js';
import { InputError } from '../../utils/idResolver.js';
import { hydrateFilterRecord } from '../../utils/verifiedFilterRecord.js';
import { foldLabel, hasRecordSearchFields, matchesRecordText, readFilteredPage, verifyRecordText } from '../shared/filteredList.js';
import { toCatalogItemSummary } from '../../swsd/mappers/catalogItem.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const CatalogItemSummaryOutput = z.object({
  id: z.number().int(),
  name: z.string(),
  state: z.string().optional(),
  category: z.string().optional(),
  subcategory: z.string().optional(),
  department: z.string().optional(),
  site: z.string().optional(),
  request_count: z.number().int().optional(),
  updated_at: z.string().optional(),
  variable_count: z.number().int().optional(),
});

export function registerListCatalogItems(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_catalog_items',
    {
      description:
        'List catalog items available in SolarWinds Service Desk. Each item ' +
        'represents an offerable service request template (e.g., "New Employee ' +
        'Onboarding", "Software Request") with a defined set of input variables ' +
        '(form fields). Use swsd_get_catalog_item to inspect a single item\'s ' +
        'variables, then swsd_create_service_request to submit a request.',
      inputSchema: validateListFilters(ListCatalogItemsInput),
      outputSchema: z.object({
        items: z.array(CatalogItemSummaryOutput),
        pagination: PaginationWithScopeOutput,
        applied_filters: z
          .record(z.string(), z.unknown())
          .describe(
            'Echo of the filters applied to this query — empty object if none. Use this to reason about whether the result count reflects your filters or the tenant total.',
          ),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async (input) => {
      try {
        const { page, per_page, ...filters } = input;
        const applied_filters = Object.fromEntries(Object.entries(filters).filter(([, value]) => typeof value === 'string' && value.trim()));
        const state = input.state?.trim() && foldLabel(input.state);
        const department = input.department?.trim() && foldLabel(input.department);
        const site = input.site?.trim() && foldLabel(input.site);
        const query = input.query?.trim();
        const match = !Object.keys(applied_filters).length ? undefined : async (row: Record<string, unknown>, id: number) => {
          const matchesText = !query || matchesRecordText(row, query);
          const needsText = !matchesText && !hasRecordSearchFields(row);
          if (!needsText && !matchesText) return false;
          const scopeLabel = (field: 'site' | 'department') => {
            const value = row[field];
            const name = typeof value === 'string' ? value : record(value)?.name;
            return typeof name === 'string' ? foldLabel(name) : value === null ? '' : undefined;
          };
          const unreadable = () => (state && (typeof row.state !== 'string' || !row.state.trim())) ||
            (department && scopeLabel('department') === undefined) || (site && scopeLabel('site') === undefined);
          if (needsText || unreadable()) {
            await hydrateFilterRecord(ctx.client, row, id, { collection: 'catalog_items', key: 'catalog_item' });
            if (query && !verifyRecordText(row, query)) return false;
            if (unreadable()) throw new InputError('SWSD omitted fields needed to verify catalog item filters.');
          }
          return (!state || (typeof row.state === 'string' && foldLabel(row.state) === state)) &&
            (!department || Boolean(scopeLabel('department')?.includes(department))) &&
            (!site || scopeLabel('site') === site);
        };
        const { items, pagination, coverage } = await readFilteredPage(ctx.client,
          { path: '/catalog_items.json', key: 'catalog_item', map: toCatalogItemSummary }, { page, per_page }, match);
        return structuredResult(
          { items, pagination, applied_filters },
          `Returned ${items.length} ${match ? 'matching ' : ''}catalog items on candidate page ${pagination.page}.` + coverage,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
