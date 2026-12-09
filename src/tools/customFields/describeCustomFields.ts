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
import { hasPaginationHeaders, PageWalk, repeatsPage } from '../../swsd/pagination.js';
import { toCustomFieldSummary } from '../../swsd/mappers/customField.js';
import { loadUiResource } from '../../mcp/uiResources.js';
import type { ToolContext } from '../../config/toolRegistry.js';

const UI_RESOURCE_URI = 'ui://swsd/custom-fields.html';
const FIELD_LIMIT = 2_000;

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
        // A one-row response can also be the first page of a paged directory.
        const path = '/custom_fields.json';
        const probe = await ctx.client.get<unknown>(path, { per_page: 1 });
        const probeRows = requireListArray(probe.body);
        if (probeRows.length > FIELD_LIMIT) throw new InputError('The custom field list exceeds the 2,000-field scan limit.');
        const probeWalk = new PageWalk();
        const first = probeWalk.observe(1, probe, probeRows.map(toCustomFieldSummary), { probeToEnd: true });
        let probeEvidence = { page: 1, ...first };
        let allFields = first.items;
        let complete = first.complete;
        let probeItems = first.items;
        let needsRepeatCheck = false;
        if (!first.incomplete && first.nextPage !== undefined && !hasPaginationHeaders(probe.headers)) {
          const next = await ctx.client.get<unknown>(path, { page: 2, per_page: 1 });
          const rows = requireListArray(next.body).map(toCustomFieldSummary);
          if (!hasPaginationHeaders(next.headers) && repeatsPage(first.items, rows)) {
            complete = first.items.length > 1;
            needsRepeatCheck = !complete;
          } else {
            const second = probeWalk.observe(2, next, rows, { probeToEnd: true });
            if (second.incomplete) throw new InputError('Could not verify consistent custom field pages.');
            probeEvidence = { page: 2, ...second };
            probeItems = [...probeItems, ...second.items];
            allFields = probeItems;
            complete = second.complete;
          }
        }
        if (!complete && !first.incomplete && first.nextPage !== undefined) {
          // Page numbers from the size-one probe cannot be reused at size 100.
          // Convert that evidence to row bounds before restarting at page one.
          const { advertisedSize, advertisedTotal, distinct, explicitNext, lastPage, page: lastProbePage } = probeEvidence;
          const min = distinct + Math.max(explicitNext === undefined ? 0 : 1, (lastPage ?? lastProbePage) - lastProbePage);
          const max = lastPage === undefined || advertisedSize === undefined ? undefined : lastPage * advertisedSize;
          const walk = new PageWalk(1, { min, max, total: advertisedTotal });
          allFields = [];
          for (let page = 1; min <= FIELD_LIMIT && (advertisedTotal ?? 0) <= FIELD_LIMIT && page <= 21; page++) {
            const response = await ctx.client.get<unknown>(path, { page, per_page: 100 });
            const rows = requireListArray(response.body).map(toCustomFieldSummary);
            if (rows.length > FIELD_LIMIT) break;
            const headerless = !hasPaginationHeaders(response.headers);
            if (page === 2 && needsRepeatCheck && headerless && repeatsPage(allFields, rows)) {
              complete = true;
              break;
            }
            if (page === 1) needsRepeatCheck &&= headerless;
            const observed = walk.observe(page, response, rows, { probeToEnd: true });
            if (observed.incomplete || observed.distinct > FIELD_LIMIT || (observed.advertisedTotal ?? 0) > FIELD_LIMIT ||
              (observed.explicitNext !== undefined && max !== undefined && observed.distinct >= max)) break;
            allFields.push(...observed.items);
            complete = observed.complete;
            if (observed.nextPage === undefined) break;
          }
          const ids = new Set(allFields.map(field => field.id));
          complete &&= probeItems.every(field => ids.has(field.id));
        }
        if (!complete || allFields.length > FIELD_LIMIT) throw new InputError('Could not verify a complete custom field list within the scan limit.');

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
