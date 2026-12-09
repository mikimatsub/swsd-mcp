import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ListUsersInput } from '../../schemas/lookup.js';
import { PaginationWithScopeOutput } from '../../schemas/output.js';
import { CandidateScanOutput } from '../../schemas/incidentOutput.js';
import { hasUnscannedCandidates, PageWalk, withTotalScope } from '../../swsd/pagination.js';
import { normalizedEmail } from '../../swsd/recordShape.js';
import { InputError } from '../../utils/idResolver.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toUserSummary } from '../../swsd/mappers/lookup.js';
import { requireListArray } from '../../swsd/list-helper.js';
import type { ToolContext } from '../../config/toolRegistry.js';
import { listDirectory } from './listDirectory.js';
import { nameMatch } from '../../utils/nameMatch.js';

const UserSummaryOutput = z.object({
  id: z.number().int(),
  name: z.string(),
  email: z.string().optional(),
  disabled: z.boolean(),
  available_for_assignment: z.boolean().optional(),
  role: z.string().optional(),
  site: z.string().optional(),
  department: z.string().optional(),
  title: z.string().optional(),
});

export function registerListUsers(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'swsd_list_users',
    {
      description:
        'List SWSD users. Returns id, name, email, disabled, available_for_assignment, role, ' +
        'site, department, title. Set `available_for_assignment_only: true` to find valid ' +
        'assignees for swsd_assign_incident on the fetched page. Set email to look up an exact address. ' +
        'Text search matches all name tokens in any order or an email substring. Exact name matches rank first. ' +
        'Text search scans up to 10,000 users unless an exact email filter is supplied.',
      inputSchema: ListUsersInput,
      outputSchema: z.object({
        users: z.array(UserSummaryOutput),
        pagination: PaginationWithScopeOutput,
        scan: CandidateScanOutput.optional(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    },
    async (input) => {
      try {
        const params: Record<string, unknown> = { page: input.page, per_page: input.per_page };
        const query = input.query?.trim();
        const email = normalizedEmail(input.email);
        const rankName = query ? nameMatch(query) : undefined;
        const emailQuery = query?.toLowerCase();
        const rank = (item: z.infer<typeof UserSummaryOutput>) => {
          if (input.available_for_assignment_only && item.available_for_assignment !== true) return 0;
          return rankName ? rankName(item.name) || (normalizedEmail(item.email)?.includes(emailQuery!) ? 1 : 0) : 1;
        };
        if (query && !email) {
          const search = await listDirectory(ctx.client, '/users.json', toUserSummary, input, { rank });
          const { items: users, pagination } = search;
          return structuredResult({ users, pagination: withTotalScope(pagination, false, true, users.length),
            scan: { candidates_scanned: search.rowsScanned, matches_in_page: users.length,
              unscanned_candidates_remain: false, client_filter_applied: true } },
          `Returned ${users.length} matching users (page ${pagination.page}${pagination.has_more ? ', more available' : ''}).`);
        }
        if (email) params.email = input.email;
        const response = await ctx.client.get<unknown>('/users.json', params);
        const rows = requireListArray(response.body);
        const observed = new PageWalk(input.page).observe(input.page, response, rows.map(toUserSummary));
        const { items, pagination } = observed;
        if (email && (observed.incomplete || items.some(item => normalizedEmail(item.email) !== email))) {
          throw new InputError('SWSD did not honor the exact user email filter.');
        }
        const local = input.available_for_assignment_only || Boolean(query);
        const filtered = local ? items.map(item => ({ item, rank: rank(item) }))
          .filter(match => match.rank > 0).sort((a, b) => b.rank - a.rank).map(match => match.item) : items;
        const scope = withTotalScope(pagination, local, Boolean(email || query), filtered.length, observed.complete);
        const scan = local || observed.incomplete ? { candidates_scanned: rows.length, matches_in_page: filtered.length,
          unscanned_candidates_remain: hasUnscannedCandidates(pagination), client_filter_applied: local,
        } : undefined;
        return structuredResult(
          { users: filtered, pagination: scope, ...(scan ? { scan } : {}) },
          `Returned ${String(filtered.length)} users (page ${String(pagination.page)}${pagination.has_more ? ', more available' : ''}${input.available_for_assignment_only ? ', filtered to assignable' : ''}).` +
          (observed.incomplete ? ' SWSD returned incomplete results.' : ''),
          observed.incomplete ? { 'swsd/incomplete': true } : undefined,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
