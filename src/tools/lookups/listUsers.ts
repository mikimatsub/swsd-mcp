import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ListUsersInput } from '../../schemas/lookup.js';
import { PaginationWithScopeOutput } from '../../schemas/output.js';
import { CandidateScanOutput } from '../../schemas/incidentOutput.js';
import { withTotalScope } from '../../swsd/pagination.js';
import { normalizedEmail, positiveId } from '../../swsd/recordShape.js';
import { InputError } from '../../utils/idResolver.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { toUserSummary } from '../../swsd/mappers/lookup.js';
import { requireListArray } from '../../swsd/list-helper.js';
import type { ToolContext } from '../../config/toolRegistry.js';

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
        'Text search uses SWSD unless combined with exact email, in which case it checks the fetched page.',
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
        if (email) params.email = input.email;
        else if (query) params.query = query;
        const { body, pagination } = await ctx.client.get<unknown>('/users.json', params);
        const rows = requireListArray(body);
        const items = rows.map(toUserSummary).filter(item => item !== null);
        if (email && (items.length !== rows.length ||
          items.some(item => !positiveId(item.id) || normalizedEmail(item.email) !== email))) {
          throw new InputError('SWSD did not honor the exact user email filter.');
        }
        const localQuery = email && query ? query.toLowerCase() : undefined;
        const local = input.available_for_assignment_only || localQuery !== undefined;
        const filtered = items.filter(item =>
          (!input.available_for_assignment_only || item.available_for_assignment === true) &&
          (!localQuery || item.name.toLowerCase().includes(localQuery) ||
            (item.email?.toLowerCase().includes(localQuery) ?? false)));
        const scope = withTotalScope(pagination, local, Boolean(email || query), filtered.length,
          items.length === rows.length && pagination.page === 1 && !pagination.has_more &&
          (pagination.total === undefined || pagination.total === rows.length));
        const scan = local ? { candidates_scanned: rows.length, matches_in_page: filtered.length,
          unscanned_candidates_remain: pagination.has_more, client_filter_applied: true } : undefined;
        return structuredResult(
          { users: filtered, pagination: scope, ...(scan ? { scan } : {}) },
          `Returned ${String(filtered.length)} users (page ${String(pagination.page)}${pagination.has_more ? ', more available' : ''}${input.available_for_assignment_only ? ', filtered to assignable' : ''}).`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );
}
