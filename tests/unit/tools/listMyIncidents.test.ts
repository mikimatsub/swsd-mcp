import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/server';
import { registerListMyIncidents } from '../../../src/tools/incidents/listMyIncidents.js';
import {
  makeFakeClient,
  getRegisteredTool,
  type FakeClient,
  type RegisteredToolInternals,
} from './_helpers/mockClient.js';
import type { ToolContext } from '../../../src/config/toolRegistry.js';


// Build a JWT with payload { user_id: 42 } - signature is opaque (not verified).
const HEADER = Buffer.from(JSON.stringify({ alg: 'HS512' })).toString('base64url');
const PAYLOAD = Buffer.from(JSON.stringify({ user_id: 42, generated_at: '2026-05-07' })).toString(
  'base64url',
);
const TEST_JWT = `${HEADER}.${PAYLOAD}.signature`;

function makeCtxWithJwt(client: FakeClient): ToolContext {
  return {
    client,
    profile: 'agent',
    env: {} as never,
    enabledTools: [],
    token: TEST_JWT,
  } satisfies ToolContext;
}

interface StructuredToolResult {
  structuredContent?: Record<string, unknown>;
}

describe('swsd_list_my_incidents - server-side params', () => {
  let server: McpServer;
  let client: FakeClient;
  let tool: RegisteredToolInternals;

  beforeEach(() => {
    server = new McpServer({ name: 'test', version: '0.0.0' });
    client = makeFakeClient();
    registerListMyIncidents(server, makeCtxWithJwt(client));
    tool = getRegisteredTool(server, 'swsd_list_my_incidents');

    client.setBodyForPath(p => p === '/groups/82.json', { id: 82, email: 'me@example.com', is_user: true });
    client.setBodyForPath(
      (path) => path === '/users/42.json',
      { id: 42, email: 'me@example.com', group_ids: [82] },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does NOT send assignee_email server-side (it is silently ignored upstream — see verified_swsd_api_quirks.md)', async () => {
    await tool.handler({ page: 1, per_page: 25 }, {});

    const get = client.calls.find((c) => c.type === 'get' && c.path === '/incidents.json');
    expect(get).toBeDefined();
    const params = get?.type === 'get' ? get.params : {};
    // Regression guard: assignee_email MUST NOT appear in the wire params.
    // Sending it would echo a misleading "filter applied" signal to the SWSD
    // server logs without actually narrowing anything.
    expect(params).not.toHaveProperty('assignee_email');
    expect(params.assigned_to).toEqual([82]);
    // Page/per_page are still sent.
    expect(params.page).toBe(1);
    expect(params.per_page).toBe(25);
  });

  it('translates updated_within to updated_from before sending', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T12:00:00Z'));

    await tool.handler({ page: 1, per_page: 25, updated_within: '7d' }, {});

    const get = client.calls.find((c) => c.type === 'get' && c.path === '/incidents.json');
    expect(get).toBeDefined();
    const params = get?.type === 'get' ? get.params : {};
    expect(params.updated_from).toBe('2026-04-29');
    expect(params).not.toHaveProperty('updated_within');
    expect(params).not.toHaveProperty('assignee_email');
    expect(params.assigned_to).toEqual([82]);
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
    expect(params.updated_from).toBe('2026-01-01');
    expect(params).not.toHaveProperty('updated_within');
  });
});

describe('swsd_list_my_incidents - verified assignee scope', () => {
  let server: McpServer;
  let client: FakeClient;
  let tool: RegisteredToolInternals;

  beforeEach(() => {
    server = new McpServer({ name: 'test', version: '0.0.0' });
    client = makeFakeClient();
    registerListMyIncidents(server, makeCtxWithJwt(client));
    tool = getRegisteredTool(server, 'swsd_list_my_incidents');
  });

  it('refuses a mixed-assignee response', async () => {
    client.setBodyForPath(p => p === '/groups/82.json', { id: 82, email: 'me@example.com', is_user: true });
    client.setBodyForPath(
      (path) => path === '/users/42.json',
      { id: 42, email: 'me@example.com', available_for_assignment: true, group_ids: [82] },
    );
    client.setBodyForPath((path) => path === '/incidents.json', [
      // Match: assignee email matches me
      { id: 1, number: 60384, name: 'mine', assignee: { email: 'me@example.com' }, requester: { email: 'a@x.com' } },
      // No match: assigned to someone else
      { id: 2, number: 60383, name: 'theirs', assignee: { email: 'other@example.com' }, requester: { email: 'b@x.com' } },
      // No match: unassigned
      { id: 3, number: 60382, name: 'unassigned', assignee: null, requester: { email: 'c@x.com' } },
      // Match: case-insensitive email match
      { id: 4, number: 60381, name: 'mine-uppercase', assignee: { email: 'ME@example.com' }, requester: { email: 'd@x.com' } },
      // No match: missing assignee field entirely
      { id: 5, number: 60380, name: 'no-assignee-field', requester: { email: 'e@x.com' } },
    ]);

    const result = (await tool.handler({ page: 1, per_page: 25 }, {})) as StructuredToolResult;

    expect(result).toMatchObject({ isError: true });
    expect(result.structuredContent).toBeUndefined();
  });

  it('reports zero from an empty personal-group result', async () => {
    client.setBodyForPath(p => p === '/users/42.json', { id: 42, email: 'me@example.com', group_ids: [82] });
    client.setBodyForPath(p => p === '/groups/82.json', { id: 82, email: 'me@example.com', is_user: true });
    const result = (await tool.handler({ page: 1, per_page: 25 }, {})) as StructuredToolResult;
    expect(result.structuredContent).toMatchObject({
      incidents: [], scan: { candidates_scanned: 0, matches_in_page: 0, client_filter_applied: false },
    });
  });

  it('surfaces the available_for_assignment=false caveat when the user cannot be assigned tickets', async () => {
    // n.yarling-style admin: Administrator role + available_for_assignment=false.
    // The user is asking a sensible question ("my tickets") but the answer is
    // structurally 0 — the tool should make this explicit, not return empty
    // with no explanation.
    client.setBodyForPath(
      (path) => path === '/users/42.json',
      { id: 42, email: 'admin@example.com', available_for_assignment: false, group_ids: [82] },
    );
    client.setBodyForPath(p => p === '/groups/82.json', { id: 82, email: 'admin@example.com', is_user: true });

    const result = (await tool.handler({ page: 1, per_page: 25 }, {})) as {
      structuredContent?: Record<string, unknown>;
      content?: Array<{ type: string; text: string }>;
    };
    // Structured: 0 matches.
    const sc = result.structuredContent ?? {};
    const incidents = sc.incidents as unknown[];
    expect(incidents).toHaveLength(0);
    // Text summary: caveat mentions available_for_assignment AND points to the
    // Group Assignment parameter.
    const text = result.content?.[0]?.text ?? '';
    expect(text).toContain('available_for_assignment=false');
    expect(text).toContain('assigned_to');
  });
});


describe('swsd_list_my_incidents - requester role', () => {
  it('uses the authenticated requester, not their user ID or assignee email', async () => {
    const client = makeFakeClient();
    client.setBodyForPath(p => p === '/users/42.json', { id: 42, email: 'me@example.com' });
    client.setBodyForPath(p => p === '/requesters.json', [{ id: 99, description: 'me@example.com' }]);
    client.setBodyForPath(p => p === '/incidents.json', [{ id: 123, name: 'mine', requester: { email: 'me@example.com' }, assignee: { email: 'someone@example.com' } }]);
    const server = new McpServer({ name: 'test', version: '0' });
    registerListMyIncidents(server, makeCtxWithJwt(client));
    const result = await getRegisteredTool(server, 'swsd_list_my_incidents').handler({ page: 1, per_page: 25, role: 'requester' }, {}) as StructuredToolResult;
    expect(result.structuredContent).toMatchObject({ role: 'requester', requester_email: 'me@example.com', incidents: [{ id: 123 }], scan: { client_filter_applied: false } });
    const call = client.calls.find(c => c.path === '/incidents.json');
    expect(call).toMatchObject({ params: { requested_by: [99] } });
    expect(result.structuredContent).not.toHaveProperty('assignee_email');
  });
  it('rejects a conflicting requester instead of silently changing who my refers to', async () => {
    const client = makeFakeClient();
    client.setBodyForPath(p => p === '/users/42.json', { id: 42, email: 'me@example.com' });
    const server = new McpServer({ name: 'test', version: '0' });
    registerListMyIncidents(server, makeCtxWithJwt(client));
    const result = await getRegisteredTool(server, 'swsd_list_my_incidents').handler({ page: 1, per_page: 25, role: 'requester', requester_email: 'other@example.com' }, {});
    expect(result).toMatchObject({ isError: true });
    expect(client.calls).toHaveLength(1);
  });
});
