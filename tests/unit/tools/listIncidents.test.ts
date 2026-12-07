import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/server';
import { registerListIncidents } from '../../../src/tools/incidents/listIncidents.js';
import {
  makeFakeClient,
  seedPersonalGroup,
  makeCtx,
  getRegisteredTool,
  type FakeClient,
  type RegisteredToolInternals,
} from './_helpers/mockClient.js';

describe('swsd_list_incidents - updated_within alias', () => {
  let server: McpServer;
  let client: FakeClient;
  let tool: RegisteredToolInternals;

  beforeEach(() => {
    server = new McpServer({ name: 'test', version: '0.0.0' });
    client = makeFakeClient();
    registerListIncidents(server, makeCtx(client));
    tool = getRegisteredTool(server, 'swsd_list_incidents');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('translates updated_within to updated_from before sending', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T12:00:00Z'));

    await tool.handler(
      { page: 1, per_page: 25, updated_within: '7d' },
      {},
    );

    const get = client.calls.find((c) => c.type === 'get' && c.path === '/incidents.json');
    expect(get).toBeDefined();
    const params = get?.type === 'get' ? get.params : {};
    expect(params.updated_from).toBe('2026-04-29');
    // updated_within is internal-only and must not leak to SWSD.
    expect(params).not.toHaveProperty('updated_within');
  });

  it('respects explicit updated_from over updated_within', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T12:00:00Z'));

    await tool.handler(
      {
        page: 1,
        per_page: 25,
        updated_within: '7d',
        updated_from: '2026-01-01',
      },
      {},
    );

    const get = client.calls.find((c) => c.type === 'get' && c.path === '/incidents.json');
    const params = get?.type === 'get' ? get.params : {};
    // The explicit value wins - NOT the 7-days-ago value.
    expect(params.updated_from).toBe('2026-01-01');
    expect(params).not.toHaveProperty('updated_within');
  });
});

interface StructuredToolResult {
  structuredContent?: Record<string, unknown>;
}

describe('swsd_list_incidents - verified party scope', () => {
  let server: McpServer;
  let client: FakeClient;
  let tool: RegisteredToolInternals;

  beforeEach(() => {
    server = new McpServer({ name: 'test', version: '0.0.0' });
    client = makeFakeClient();
    registerListIncidents(server, makeCtx(client));
    tool = getRegisteredTool(server, 'swsd_list_incidents');
  });

  it('does NOT send assignee_email / requester_email server-side (regression guard)', async () => {
    seedPersonalGroup(client, 'a@x.com');
    client.setBodyForPath(p => p === '/requesters.json', [{ id: 99, description: 'r@x.com' }]);
    await tool.handler(
      { page: 1, per_page: 25, assignee_email: 'a@x.com', requester_email: 'r@x.com' },
      {},
    );
    const get = client.calls.find((c) => c.type === 'get' && c.path === '/incidents.json');
    const params = get?.type === 'get' ? get.params : {};
    // Neither ignored email parameter should be sent directly.
    expect(params).not.toHaveProperty('assignee_email');
    expect(params).not.toHaveProperty('requester_email');
    expect(params).toMatchObject({ assigned_to: [82], requested_by: [99] });
  });

  it('rejects a mixed response even when some rows match the assignee', async () => {
    seedPersonalGroup(client, 'a@x.com');
    client.setLookupBody([
      { id: 1, name: 'mine', assignee: { email: 'a@x.com' }, requester: { email: 'r@x.com' } },
      { id: 2, name: 'theirs', assignee: { email: 'b@x.com' }, requester: { email: 'r@x.com' } },
      { id: 3, name: 'unassigned', assignee: null, requester: { email: 'r@x.com' } },
      { id: 4, name: 'mine-uppercase', assignee: { email: 'A@X.com' }, requester: { email: 'r@x.com' } },
    ]);

    const result = (await tool.handler(
      { page: 1, per_page: 25, assignee_email: 'a@x.com' },
      {},
    )) as StructuredToolResult;

    expect(result).toMatchObject({ isError: true });
    expect(result.structuredContent).toBeUndefined();
  });

  it('intersects verified assignee and requester keys', async () => {
    seedPersonalGroup(client, 'a@x.com');
    client.setBodyForPath(p => p === '/requesters.json', [{ id: 99, description: 'r@x.com' }]);
    client.setBodyForPath(p => p === '/incidents.json', [
      { id: 1, name: 'both', assignee: { email: 'a@x.com' }, requester: { email: 'r@x.com' } },
    ]);

    const result = (await tool.handler(
      { page: 1, per_page: 25, assignee_email: 'a@x.com', requester_email: 'r@x.com' },
      {},
    )) as StructuredToolResult;
    const incidents = (result.structuredContent?.incidents ?? []) as Array<{ id: number }>;
    expect(incidents.map((i) => i.id)).toEqual([1]);
  });

  it('client_filter_applied=false when no party filter is given (no behavior change)', async () => {
    client.setLookupBody([
      { id: 1, name: 'a', assignee: { email: 'a@x.com' }, requester: { email: 'r@x.com' } },
      { id: 2, name: 'b', assignee: { email: 'b@x.com' }, requester: { email: 's@x.com' } },
    ]);
    const result = (await tool.handler({ page: 1, per_page: 25 }, {})) as StructuredToolResult;
    const sc = result.structuredContent ?? {};
    const scan = sc.scan as { client_filter_applied: boolean; matches_in_page: number };
    expect(scan.client_filter_applied).toBe(false);
    // Without a party filter, all candidates pass through unchanged.
    expect(scan.matches_in_page).toBe(2);
  });
});
