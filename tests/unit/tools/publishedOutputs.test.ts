import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import { expect, it } from 'vitest';
import { registerTools } from '../../../src/config/toolRegistry.js';
import { makeCtx, makeFakeClient } from './_helpers/mockClient.js';
import { publishedOutputs } from './_helpers/publishedOutputs.js';

const negotiatedTools = new Set(['swsd_get_group', 'swsd_list_groups', 'swsd_list_tasks', 'swsd_ticket_stats']);

function omitDescriptions(value: unknown, field = ''): unknown {
  if (Array.isArray(value)) return value.map(item => omitDescriptions(item));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => field === 'properties' || key !== 'description')
    .map(([key, child]) => [key, omitDescriptions(child, key)]));
}

it('preserves the default output contract of all 148 tools discovered on 3.6.0', async () => {
  const server = new McpServer({ name: 'output-contract', version: '0.0.0' });
  const client = new Client({ name: 'output-contract-client', version: '0.0.0' });
  registerTools(server, { ...makeCtx(makeFakeClient()), profile: 'operations' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    expect(tools.map(tool => tool.name).sort()).toEqual(Object.keys(publishedOutputs).sort());
    for (const { name, outputSchema } of tools) {
      let defaultSchema: unknown = outputSchema ?? null;
      // Each explicitly negotiated output declares the published branch first.
      if (negotiatedTools.has(name)) {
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
