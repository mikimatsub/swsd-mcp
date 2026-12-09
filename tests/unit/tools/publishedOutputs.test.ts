import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import { expect, it } from 'vitest';
import { registerTools } from '../../../src/config/toolRegistry.js';
import { makeCtx, makeFakeClient } from './_helpers/mockClient.js';
import { publishedOutputs } from './_helpers/publishedOutputs.js';

const taskLists = new Set(['swsd_list_tasks', 'swsd_list_incident_tasks', 'swsd_list_record_tasks']);
const negotiatedTools = new Set(['swsd_get_group', 'swsd_list_groups', 'swsd_list_tasks', 'swsd_ticket_stats']);

type InputSchema = Awaited<ReturnType<Client['listTools']>>['tools'][number]['inputSchema'];
// STDIO tools/list, operations profile with writes disabled. Captured from v3.6.0
// (dbc62a53ddb199a6dbb8ace84527ab12493e10ab) and matched against the installed npm release.
const publishedInputs: Record<string, InputSchema> = JSON.parse(
  readFileSync(new URL('../../fixtures/tool-inputs-3.6.0.json', import.meta.url), 'utf8'),
);

const requiredOnCreate: Record<string, string[]> = {
  swsd_create_contract: ['manufacturer_name'],
  swsd_create_hardware_asset: ['serial_number'],
  swsd_create_purchase_order: ['vendor_name', 'buyer_email'],
  swsd_create_vendor: ['vendor_type'],
};

function omitDescriptions(value: unknown, field = ''): unknown {
  if (Array.isArray(value)) return value.map(item => omitDescriptions(item));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => field === 'properties' || key !== 'description')
    .map(([key, child]) => [key, omitDescriptions(child, key)]));
}

it('checks the published tool contracts plus intentional input changes', async () => {
  const server = new McpServer({ name: 'output-contract', version: '0.0.0' });
  const client = new Client({ name: 'output-contract-client', version: '0.0.0' });
  registerTools(server, { ...makeCtx(makeFakeClient()), profile: 'operations' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    const addedTools = ['swsd_delete_attachment'];
    expect(tools.map(tool => tool.name).sort()).toEqual([...Object.keys(publishedOutputs), ...addedTools].sort());
    expect(tools.map(tool => tool.name).sort()).toEqual([...Object.keys(publishedInputs), ...addedTools].sort());
    for (const { name, inputSchema, outputSchema } of tools) {
      if (addedTools.includes(name)) continue;
      const publishedInput = structuredClone(publishedInputs[name]!);
      const required = requiredOnCreate[name];
      if (required) publishedInput.required = [...publishedInput.required ?? [], ...required];
      if (name === 'swsd_create_problem') {
        publishedInput.properties!.state = publishedInputs.swsd_update_problem!.properties!.state;
      }
      // An unsupported privacy alias must fail validation before a public comment can be posted.
      if (name === 'swsd_add_record_comment') publishedInput.additionalProperties = false;
      const { properties, additionalProperties, ...header } = inputSchema;
      const currentProperties = { ...properties };
      // These optional inputs negotiate additional behavior without changing published fields.
      const additions = name === 'swsd_ticket_stats' ? ['result_format', 'group']
        : negotiatedTools.has(name) ? ['result_format'] : [];
      if (name === 'swsd_delete_incident') additions.push('delete_attachments', 'confirm_attachment_ids');
      if (name === 'swsd_create_incident' || name === 'swsd_update_incident') {
        additions.push('due_at');
        const dueAt = currentProperties.due_at as { anyOf: { format: string }[] };
        expect(dueAt.anyOf.map(branch => branch.format).sort()).toEqual(['date', 'date-time']);
      }
      if (taskLists.has(name)) additions.push('include_completed_at');
      for (const key of additions) {
        expect(currentProperties, name).toHaveProperty(key);
        expect(inputSchema.required ?? [], name).not.toContain(key);
        delete currentProperties[key];
      }
      if (name === 'swsd_update_task') {
        const dueAt = currentProperties.due_at as { anyOf: { format: string }[] };
        expect(dueAt.anyOf.map(branch => branch.format).sort()).toEqual(['date', 'date-time']);
        currentProperties.due_at = dueAt.anyOf.find(branch => branch.format === 'date-time');
      }
      if (name === 'swsd_create_contract' || name === 'swsd_update_contract') {
        for (const field of ['start_date', 'end_date']) {
          const date = currentProperties[field] as { anyOf: { format: string }[] };
          expect(date.anyOf.map(branch => branch.format).sort()).toEqual(['date', 'date-time']);
          currentProperties[field] = date.anyOf.find(branch => branch.format === 'date');
        }
      }
      // Round 1 increased the stats scan defaults to fit the observed tenant population.
      if (name === 'swsd_ticket_stats') {
        expect(currentProperties.max_pages, name).toMatchObject({ default: 10 });
        expect(currentProperties.per_page, name).toMatchObject({ default: 100 });
        currentProperties.max_pages = { ...currentProperties.max_pages as object, default: 5 };
        currentProperties.per_page = { ...currentProperties.per_page as object, default: 25 };
      }
      // JSON Schema's omitted, true and empty-schema forms all allow any extra property.
      const open = additionalProperties === true || (additionalProperties && typeof additionalProperties === 'object' &&
        Object.keys(additionalProperties).length === 0);
      expect(omitDescriptions({
        ...header, ...(properties === undefined ? {} : { properties: currentProperties }),
        ...(additionalProperties === undefined || open ? {} : { additionalProperties }),
      }), name).toEqual(omitDescriptions(publishedInput));

      let defaultSchema: unknown = outputSchema ?? null;
      // Each explicitly negotiated output declares the published branch first.
      if (negotiatedTools.has(name) || taskLists.has(name)) {
        const { anyOf, ...header } = defaultSchema as { anyOf: object[] };
        defaultSchema = { ...header, ...anyOf[0] };
      }
      expect(omitDescriptions(defaultSchema), name).toEqual(omitDescriptions(publishedOutputs[name]));
    }
  } finally {
    await client.close();
    await server.close();
  }
});
