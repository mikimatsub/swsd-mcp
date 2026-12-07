import { InputError } from '../../utils/idResolver.js';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { DescribeCustomFieldsInput } from '../../schemas/customField.js';
import { PaginationOutput } from '../../schemas/output.js';
import { structuredResult } from '../../mcp/output.js';
import { mapSwsdError } from '../../swsd/errors.js';
import { requireListArray } from '../../swsd/list-helper.js';
import { observePageBounds } from '../../swsd/pagination.js';
import { toCustomFieldSummary } from '../../swsd/mappers/customField.js';
import { loadUiResource } from '../../mcp/uiResources.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const UI_RESOURCE_URI = 'ui://swsd/custom-fields.html';

const CustomFieldSummaryOutput = z.object({
  id: z.number().int(),
  name: z.string(),
  type: z
    .string()
    .describe('Human-readable field type (e.g. "Text", "Date", "Dropdown", "Multi-picklist").'),
  required: z.boolean(),
  active: z.boolean(),
  scope: z
    .string()
    .optional()
    .describe('Scope name (e.g. "Global", "Service_Catalog", "Incident").'),
  module: z.string().optional().describe('Module the field is scoped to, when applicable.'),
  values: z
    .array(z.string())
    .optional()
    .describe('Allowed values for Dropdown / Multi-picklist field types.'),
  help_text: z.string().optional(),
  searchable: z.boolean(),
});

export function registerDescribeCustomFields(
  server: McpServer,
  ctx: ToolContext,
): void {
  registerAppTool(
    server,
    'swsd_describe_custom_fields',
    {
      description:
        "List the SWSD tenant's custom-field schema. Returns id, name, type " +
        '(e.g. "Text", "Dropdown", "Date"), required, scope, module, allowed ' +
        '`values` for dropdown fields, and help_text. Useful for understanding ' +
        'tenant configuration and documenting integrations. Default returns ' +
        'active fields only — pass `active_only: false` to see retired ones too. ' +
        'Filter by `scope` or `module` to narrow the surface (the tenant may ' +
        'have 100+ fields). v2 NOTE: custom field WRITES are now supported via the `custom_fields` ' +
        'parameter on swsd_create_incident, swsd_update_incident, ' +
        'swsd_create_solution, and swsd_update_solution. Pass ' +
        '`custom_fields: [{name, value}]` (name-keyed for portability). ' +
        'Validated field types: Text, Dropdown, Number, Checkbox, Date. ' +
        'Multi_picklist and User-type writes are not yet supported — set ' +
        'those via the SWSD UI.',
      inputSchema: DescribeCustomFieldsInput,
      outputSchema: z.object({
        custom_fields: z.array(CustomFieldSummaryOutput),
        pagination: PaginationOutput,
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true, idempotentHint: true },
      _meta: { ui: { resourceUri: UI_RESOURCE_URI } },
    },
    async (input) => {
      try {
        // Some tenants return all definitions regardless of the requested size.
        // Keep that request and restart with a stable size only after SWSD
        // explicitly reports another page.
        const path = '/custom_fields.json';
        const probe = await ctx.client.get<unknown>(path, { per_page: 1 });
        const probeRows = requireListArray(probe.body);
        const hasHeaders = ['link', 'x-total-pages', 'x-total-count', 'x-total'].some(key => probe.headers.has(key));
        const paged = hasHeaders && probe.pagination.has_more && probe.pagination.total !== probeRows.length;
        const allFields = [];
        const ids = new Set<number>();
        let bounds: { total?: number; lastPage?: number } = { total: probe.pagination.total };
        let complete = false;
        for (let page = 1; page <= (paged ? 20 : 1); page++) {
          if ((bounds.total ?? 0) > 2_000) break;
          const response = paged ? await ctx.client.get<unknown>(path, { page, per_page: 100 }) : probe;
          const { pagination } = response;
          const rows = paged ? requireListArray(response.body) : probeRows;
          const observed = observePageBounds(bounds, response, ids.size + rows.length);
          bounds = observed;
          if (observed.conflict || pagination.page !== page || ids.size + rows.length > 2_000 ||
            (observed.total ?? 0) > 2_000 || (!rows.length && page > 1 && observed.lastPage === page)) break;
          for (const value of rows) {
            const field = toCustomFieldSummary(value);
            if (!field || ids.has(field.id)) throw new InputError('SWSD returned an unreadable or repeated custom field.');
            ids.add(field.id);
            allFields.push(field);
          }
          if (!paged || !observed.more) {
            complete = (observed.total === undefined || ids.size === observed.total) &&
              (!paged || ids.size > probeRows.length);
            break;
          }
          if (!rows.length || (observed.total !== undefined && ids.size >= observed.total) ||
            (pagination.next_page ?? page + 1) !== page + 1) break;
        }
        if (!complete) throw new InputError('Could not verify a complete custom field list within the scan limit.');

        let filtered = allFields;
        if (input.active_only) filtered = filtered.filter((f) => f.active);
        if (input.scope) filtered = filtered.filter((f) => f.scope === input.scope);
        if (input.module) filtered = filtered.filter((f) => f.module === input.module);

        const total = filtered.length;
        const startIdx = (input.page - 1) * input.per_page;
        const pageItems = filtered.slice(startIdx, startIdx + input.per_page);
        const has_more = startIdx + input.per_page < total;

        const filterNotes: string[] = [];
        if (input.active_only) filterNotes.push('active');
        if (input.scope) filterNotes.push(`scope=${input.scope}`);
        if (input.module) filterNotes.push(`module=${input.module}`);
        const note = filterNotes.length > 0 ? ` filtered to ${filterNotes.join(', ')}` : '';

        return structuredResult(
          {
            custom_fields: pageItems,
            pagination: {
              page: input.page,
              per_page: input.per_page,
              total,
              has_more,
              next_page: has_more ? input.page + 1 : undefined,
            },
          },
          `Returned ${String(pageItems.length)} of ${String(total)} custom fields ` +
            `(page ${String(input.page)}${has_more ? ', more available' : ''}${note}).`,
        );
      } catch (err) {
        return mapSwsdError(err);
      }
    },
  );

  registerAppResource(
    server,
    'swsd-custom-fields-ui',
    UI_RESOURCE_URI,
    { description: 'Custom fields explorer rendered by Apps-capable hosts.' },
    () => ({
      contents: [
        {
          uri: UI_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: loadUiResource('custom-fields'),
        },
      ],
    }),
  );
}
