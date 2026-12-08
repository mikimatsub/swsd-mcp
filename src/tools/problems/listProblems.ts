import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ListProblemsInput } from '../../schemas/problem.js';
import { PaginationWithScopeOutput } from '../../schemas/output.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { CandidateScanOutput } from '../../schemas/incidentOutput.js';
import { normalizedEmail, record } from '../../swsd/recordShape.js';
import { InputError } from '../../utils/idResolver.js';
import { foldLabel, hasRecordDescription, hydrateFilterRecord, matchesRecordText, readFilteredPage } from '../shared/filteredList.js';
import { toProblemSummary } from '../../swsd/mappers/problem.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const ProblemSummaryOutput = z.object({
  id: z.number().int(),
  number: z.number().int().optional(),
  name: z.string(),
  state: z.string().optional(),
  priority: z.string().optional(),
  category: z.string().optional(),
  subcategory: z.string().optional(),
  description: z.string().optional(),
  description_no_html: z.string().optional(),
  requester: z
    .object({
      id: z.number().int().optional(),
      name: z.string().optional(),
      email: z.string().optional(),
    })
    .optional(),
  assignee: z
    .object({
      id: z.number().int().optional(),
      name: z.string().optional(),
      email: z.string().optional(),
    })
    .optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
  url: z
    .string()
    .optional()
    .describe('SWSD UI URL for this problem (from href_account_domain).'),
});

function readLabel(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function stateLabel(label: string): string {
  return foldLabel(label).replace(/[_\s]+/g, ' ').trim();
}

export function registerListProblems(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_problems',
    {
      description:
        'List SWSD problems (ITIL problem records) with structured filters and ' +
        'pagination. Returns compact summaries (id, name, state, priority, category, ' +
        'requester, assignee, updated_at) — call swsd_get_problem for the full ' +
        'detail of any one row. Filters apply to each fetched page ' +
        '(multiple values within a filter are OR-ed). Use this when investigating ' +
        'recurring incidents or identifying root causes that span multiple tickets.',
      inputSchema: ListProblemsInput,
      outputSchema: z.object({
        problems: z.array(ProblemSummaryOutput),
        pagination: PaginationWithScopeOutput,
        scan: CandidateScanOutput,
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
        const query = filters.query?.trim();
        const states = new Set(filters.state?.map(stateLabel));
        const excluded = new Set(filters.state_is_not?.map(stateLabel));
        const priorities = new Set(filters.priority?.map(foldLabel));
        const assignee = normalizedEmail(filters.assignee_email);
        const requester = normalizedEmail(filters.requester_email);
        const applied_filters = Object.fromEntries(Object.entries({ ...filters, query })
          .filter(([, value]) => Array.isArray(value) ? value.length > 0 : Boolean(value)));
        const match = !Object.keys(applied_filters).length ? undefined : async (row: Record<string, unknown>, id: number) => {
          const personMissing = (field: 'assignee' | 'requester') =>
            row[field] !== null && !normalizedEmail(record(row[field])?.email);
          const unreadable = () => ((states.size || excluded.size) && !readLabel(row.state)) ||
            (priorities.size && !readLabel(row.priority)) || (assignee && personMissing('assignee')) ||
            (requester && personMissing('requester'));
          const hydrate = async () => {
            await hydrateFilterRecord(ctx.client, row, id, { collection: 'problems', key: 'problem' });
            if (unreadable()) throw new InputError('SWSD omitted fields needed to verify the problem filters.');
          };
          const matchesScope = () => {
            const state = stateLabel(readLabel(row.state) ?? '');
            return (!states.size || states.has(state)) && !excluded.has(state) &&
              (!priorities.size || priorities.has(foldLabel(readLabel(row.priority) ?? ''))) &&
              (!assignee || normalizedEmail(record(row.assignee)?.email) === assignee) &&
              (!requester || normalizedEmail(record(row.requester)?.email) === requester);
          };
          const missingScope = Boolean(unreadable());
          if (missingScope) await hydrate();
          if (!matchesScope()) return false;
          if (!query || matchesRecordText(row, query)) return true;
          if (missingScope || hasRecordDescription(row)) return false;
          await hydrate();
          return matchesScope() && matchesRecordText(row, query);
        };
        const { items: problems, pagination, scan } = await readFilteredPage(
          ctx.client, { path: '/problems.json', key: 'problem', map: toProblemSummary }, { page, per_page }, match,
        );
        return structuredResult(
          { problems, pagination, applied_filters, scan },
          `Returned ${problems.length} ${match ? 'matching ' : ''}problems on candidate page ${pagination.page}.` +
          (scan.unscanned_candidates_remain ? ' More candidate pages remain.' : ''),
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
