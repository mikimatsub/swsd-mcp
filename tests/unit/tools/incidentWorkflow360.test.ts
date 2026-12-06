import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import { afterEach, expect, it, vi } from 'vitest';
import { EnvSchema } from '../../../src/config/env.js';
import { registerTools } from '../../../src/config/toolRegistry.js';
import { createSwsdClient } from '../../../src/swsd/client.js';
import { extractPagination } from '../../../src/swsd/pagination.js';
import { computeSlaRisk } from '../../../src/swsd/mappers/slaRisk.js';
import { makeCtx } from './_helpers/mockClient.js';

const email = 'operator@example.test';
const queue = 31;
const personalGroup = 82;
const id = 180000007;
const path = '/incidents/180000007.json';
const incident = {
  id, number: 304, name: 'Adobe request', description: '<p>China</p>', state: 'Assigned',
  requester: { email, id: 52 }, assignee: { email }, group_assignee: { id: queue, name: 'Help Desk' },
  created_by: { id: 52, email }, sub_category: { name: 'Applications' }, origin: 'Portal',
  created_at: '2026-11-03T00:00:00Z', updated_at: '2026-11-04T00:00:00Z',
  due_at: '2026-11-05T12:00:00Z',
};
const json = (value: unknown, headers?: HeadersInit, status = 200) =>
  Response.json(value, { headers, status });
const party = (url: URL) => {
  switch (url.pathname) {
    case '/users/54.json': return json({ user: { id: 54, email, group_ids: [queue, personalGroup] } });
    case '/users.json': return json([{ id: 54, email, group_ids: [queue, personalGroup] }]);
    case '/groups/31.json': return json({ id: queue, email, is_user: false });
    case '/groups/82.json': return json({ group: { id: personalGroup, email, is_user: true } });
    case '/requesters.json': return json([{ id: 52, description: email }]);
  }
};

type Responder = (url: URL, init?: RequestInit) => Response | undefined;
async function call(
  name: string, args: Record<string, unknown>, respond: Responder, mode?: 'disabled' | 'dry-run',
  concurrentArgs?: Record<string, unknown>,
) {
  const requests: Array<{ url: URL; method?: string; body?: BodyInit | null }> = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    requests.push({ url, method: init?.method, body: init?.body });
    return respond(url, init) ?? json([], undefined, 404);
  });
  const header = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ user_id: 54 })).toString('base64url');
  const token = [header, payload, randomUUID()].join('.');
  const env = EnvSchema.parse({ SWSD_BASE_URL: 'https://api.samanage.com/', SWSD_RETRY_MAX_ATTEMPTS: 0, SWSD_WRITE_MODE: mode });
  const swsd = createSwsdClient({ env, token });
  const server = new McpServer({ name: 'fixture', version: '0.0.0' });
  registerTools(server, { ...makeCtx(swsd), env, token, profile: 'operations' });
  const client = new Client({ name: 'fixture-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const [result, concurrent] = await Promise.all([
      client.callTool({ name, arguments: args }),
      concurrentArgs && client.callTool({ name, arguments: concurrentArgs }),
    ]);
    return { result, concurrent, requests, data: result.structuredContent };
  } finally {
    await client.close();
    await server.close();
  }
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it.each(['swsd_list_incidents', 'swsd_list_my_incidents', 'swsd_my_queue', 'swsd_sla_risk', 'swsd_ticket_stats'])(
  '#257 %s sends the queue key and, when supplied, a separate verified personal group', async name => {
    const args = { assigned_to_group: queue, ...(name === 'swsd_ticket_stats' ? {} : { assignee_email: email }) };
    const { result, requests } = await call(name, args, url => party(url) ?? json([incident], { 'X-Total-Count': '1' }));
    const lists = requests.filter(({ url }) => url.pathname === '/incidents.json');
    expect(lists.length).toBeGreaterThan(0);
    for (const { url } of lists) {
      expect(url.searchParams.getAll('assigned_to_group[]')).toEqual(['31']);
      expect(url.searchParams.getAll('assigned_to[]')).toEqual(name === 'swsd_ticket_stats' ? [] : ['82']);
    }
    expect(result.isError).not.toBe(true);
  });

it('#257 distinguishes an absent user from an unresolved group and never reads incidents', async () => {
  for (const missing of [true, false]) {
    const { result, data, requests } = await call('swsd_list_incidents', { page: 9, assignee_email: email }, url => {
      if (url.pathname === '/users.json' && missing) return json([]);
      if (url.pathname === '/groups/82.json') return json({}, undefined, 403);
      return party(url) ?? json([incident]);
    });
    expect(requests.some(({ url }) => url.pathname === '/incidents.json')).toBe(false);
    if (missing) expect(data?.pagination).toMatchObject({ page: 9, total: 0, matched_total: 0 });
    else expect(result.isError).toBe(true);
  }
});

it('#258 pairs upper-only dates and fixes both stats streams', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-06T00:00:00Z'));
  const respond: Responder = url => {
    for (const field of ['created', 'updated']) {
      if (url.searchParams.has(field + '_to') && !url.searchParams.has(field + '_from')) return json({}, undefined, 400);
    }
    return json([incident]);
  };
  const list = await call('swsd_list_incidents', { created_to: '2026-11-06', updated_to: '2026-11-06' }, respond);
  expect(list.requests[0]?.url.searchParams.get('created_from')).toBe('1970-01-01');
  expect(list.requests[0]?.url.searchParams.get('updated_from')).toBe('1970-01-01');
  expect(list.result.isError).not.toBe(true);
  const stats = await call('swsd_ticket_stats', {}, respond);
  expect(stats.result.isError).not.toBe(true);
  expect(stats.requests[1]?.url.searchParams.get('updated_from')).toBe('2026-10-30T00:00:00.000Z');
});

it('#258 widens a day alias upstream and uses the exact UTC midnight locally', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-05T01:02:00Z'));
  const { data, requests } = await call('swsd_list_incidents', { updated_within: '1d' },
    () => json([{ ...incident, id: id + 1, updated_at: '2026-11-03T23:59:59Z' }, incident]));
  expect(requests[0]?.url.searchParams.get('updated_from')).toBe('2026-11-03');
  expect(data?.incidents).toEqual([expect.objectContaining({ id })]);
});

it.each([['groups', 'group'], ['roles', 'role'], ['categories', 'category']])(
  '#259 searches every %s page and pages the match set', async (plural, singular) => {
    const { data, requests } = await call('swsd_list_' + plural, { query: 'desk', per_page: 1, page: 2 }, url => {
      const number = Number(url.searchParams.get('page'));
      return json([{ [singular]: { id: number, name: number === 1 ? 'Help Desk' : 'Service DESK' } }],
        { 'X-Per-Page': '1', 'X-Total-Pages': '2', 'X-Total-Count': '2' });
    });
    expect(requests.map(({ url }) => url.searchParams.toString())).toEqual(['page=1&per_page=100', 'page=2&per_page=100']);
    expect(data?.[plural]).toEqual([expect.objectContaining({ name: 'Service DESK' })]);
    expect(data?.pagination).toMatchObject({ page: 2, per_page: 1, total: 2, has_more: false });
  });

it('#259 uses the server user query and scopes locally filtered counts', async () => {
  const { data, requests } = await call('swsd_list_users', { query: 'operator', available_for_assignment_only: true },
    () => json([{ id: 54, name: 'Operator', email }], { 'X-Total-Count': '100' }));
  expect(requests[0]?.url.searchParams.get('query')).toBe('operator');
  expect(data?.pagination).toMatchObject({ total_scope: 'upstream', matched_total: null });
});

it('#260 scopes search before matching a candidate page', async () => {
  const { data, requests } = await call('swsd_list_incidents', { query: 'China', states: ['Assigned'], page: 2 }, url =>
    url.searchParams.has('query') ? json([{ ...incident, state: 'Closed' }]) : json([incident], { 'X-Total-Count': '60' }));
  expect(requests[0]?.url.searchParams.has('query')).toBe(false);
  expect(data?.incidents).toEqual([expect.objectContaining({ state: 'Assigned' })]);
  expect(data?.pagination).toMatchObject({ total: 60, total_scope: 'upstream', matched_total: null, next_page: 3 });
});

it('#261 sends the uppercase native AND and echoes the requested mode', async () => {
  const { data, requests } = await call('swsd_list_incidents', { query: '"adobe" or china', query_match: 'all' }, () => json([]));
  expect(requests[0]?.url.searchParams.get('query')).toBe('adobe AND china');
  expect(data?.applied_filters).toMatchObject({ query: '"adobe" or china', query_match: 'all' });
});

it('#262 projects compact fields and matches typed raw row predicates', async () => {
  const scoped = { ...incident, assignee: null, custom_fields_values: [{ name: 'Flag', value: false }] };
  const { data, requests } = await call('swsd_list_incidents', {
    created_by_email: email, unassigned: true, subcategories: ['applications'], origins: ['PORTAL'],
    custom_field: { name: 'flag', value: false }, query: 'adobe china', query_match: 'all',
  }, url => party(url) ?? json([scoped, { ...scoped, id: id + 1, assignee: undefined }]));
  expect(requests.at(-1)?.url.searchParams.getAll('created_by[]')).toEqual(['52']);
  expect(data?.incidents).toEqual([expect.objectContaining({
    id, group: 'Help Desk', created_by_email: email, origin: 'Portal', subcategory: 'Applications',
  })]);
});

it('#262 discovers cross-ticket tasks and projects their long-layout parent', async () => {
  const { data, requests } = await call('swsd_list_tasks', { assignee_email: email, states: ['Assigned'] }, url =>
    party(url) ?? json([{ id: 14, name: 'Check', state: 'Assigned', assignee: { email }, parent: { incident } }]));
  expect(requests.at(-1)?.url.pathname).toBe('/tasksv2.json');
  expect(requests.at(-1)?.url.searchParams.get('layout')).toBe('long');
  expect(data?.tasks).toEqual([expect.objectContaining({ parent: { type: 'incident', id, number: 304, name: 'Adobe request' } })]);
});

it('#262 searches hardware with the literal prefix and accepts its documented wrapper', async () => {
  const { data, requests } = await call('swsd_list_hardware_assets', { query: 'Think*' }, () => json([{ hardware: { id: 18, name: 'ThinkPad' } }]));
  expect(requests[0]?.url.searchParams.get('query')).toBe('Think*');
  expect(data).toEqual(expect.objectContaining({ hardware_assets: [expect.objectContaining({ id: 18 })] }));
});

it('#262 previews create and queue-only assign with documented names', async () => {
  const created = await call('swsd_create_incident', {
    name: 'New ticket', group_name: 'Service Desk', category_name: 'IT', subcategory_name: 'Laptop', cc: [email],
  }, () => undefined, 'dry-run');
  const assigned = await call('swsd_assign_incident', { id, group_name: '' }, () => undefined, 'dry-run');
  expect(created.data?.request).toMatchObject({ body: { incident: {
    group_assignee: { name: 'Service Desk' }, category: { name: 'IT' }, subcategory: { name: 'Laptop' }, cc: [email],
  } } });
  expect(assigned.data?.request).toMatchObject({ body: { incident: { group_assignee: { name: '' } } } });
});

it('#262 conserves and replaces CC with normalized addresses', async () => {
  const { data, requests } = await call('swsd_update_incident', {
    id, requester_email: email, cc: ['added@example.test'], cc_remove: ['remove@example.test'],
  }, () => json({ ...incident, cc: ['Operator <OPERATOR@example.test>', 'remove@example.test'] }), 'dry-run');
  expect(requests.map(({ url }) => url.pathname)).toEqual([path]);
  expect(data?.request).toMatchObject({ body: { incident: {
    requester: { email }, cc: ['OPERATOR@example.test', 'added@example.test'],
  } } });
});

it('#262 merges record numbers by hydrating links, never using internal IDs as numbers', async () => {
  const { data } = await call('swsd_link_records_to_incident', { incident_id: id, change_numbers: [26] }, url => {
    if (url.pathname === path) return json({ ...incident, changes: [{ id: 183000777, href: '/untrusted' }] });
    if (url.pathname === '/changes/183000777.json') return json({ change: { id: 183000777, number: 23 } });
  }, 'dry-run');
  expect(data?.request).toMatchObject({ body: { incident: { changes: [{ number: 23 }, { number: 26 }] } } });
});

it('rejects an unknown existing solution collection and performs no write', async () => {
  const { result, requests } = await call('swsd_link_solution_to_incident', { incident_id: id, solution_id: 180000009 },
    () => json(incident));
  expect(result.isError).toBe(true);
  expect(requests.map(({ method }) => method)).toEqual(['GET']);
});

it('uses effective pagination and classifies SLA risk before rounding', () => {
  const headers = new Headers({ 'X-Per-Page': '25', 'X-Total-Pages': '3' });
  expect(extractPagination(headers, 1, 100, 25)).toMatchObject({ per_page: 25, has_more: true, next_page: 2 });
  expect(computeSlaRisk('2026-11-05T00:00:00Z', [], 24, new Date('2026-11-05T00:00:00.001Z')).risk).toBe('breached');
});

it('#259 fails a directory search with over 2,000 candidates', async () => {
  const { result, requests } = await call('swsd_list_groups', { query: 'desk' }, () =>
    json([{ id: 31, name: 'Help Desk' }], { 'X-Total-Count': '2001' }));
  expect(result.isError).toBe(true);
  expect(requests).toHaveLength(1);
});

it('keeps empty problem filters and blank text out of the request and count scope', async () => {
  const { data, requests } = await call('swsd_list_problems', { state: [], priority: [], state_is_not: [], query: '   ' },
    () => json([], { 'X-Total-Count': '0' }));
  expect(requests[0]?.url.searchParams.has('query')).toBe(false);
  expect(data?.applied_filters).toEqual({});
  expect(data?.pagination).toMatchObject({ total_scope: 'tenant' });
});

it('forwards long layout and reads the documented other_asset envelope', async () => {
  const { data, requests } = await call('swsd_list_other_assets', { detail_level: 'long' },
    () => json([{ other_asset: { id: 45, name: 'Test asset' } }]));
  expect(requests[0]?.url.searchParams.get('layout')).toBe('long');
  expect(data?.other_assets).toEqual([expect.objectContaining({ id: 45 })]);
});

it('#262 detects an ignored queue edit even when SWSD sends a successful response', async () => {
  const { result, requests } = await call('swsd_assign_incident', { id, group_name: 'Other Queue' }, () => json(incident));
  expect(result.isError).toBe(true);
  expect(requests.map(({ method }) => method)).toEqual(['PUT', 'GET']);
});

it('#262 validates category and CC conflicts before any calls', async () => {
  const wrongCategory = await call('swsd_create_incident', { name: 'New', subcategory_name: 'Laptop' }, () => json(incident));
  expect(wrongCategory.result.isError).toBe(true);
  expect(wrongCategory.requests).toHaveLength(0);
  const overlap = await call('swsd_update_incident', { id, cc: [email], cc_remove: [email.toUpperCase()] }, () => json(incident));
  expect(overlap.result.isError).toBe(true);
  expect(overlap.requests).toHaveLength(0);
});

it('resolves an exact incident display number on a later page', async () => {
  const { result, requests } = await call('swsd_get_incident', { id: incident.number }, url => {
    if (url.pathname === path) return json(incident);
    return url.searchParams.get('page') === '1'
      ? json([{ ...incident, number: 402, name: 'Mentions 304' }], { 'X-Total-Pages': '2' })
      : json([incident], { 'X-Total-Pages': '2' });
  });
  expect(result.isError).not.toBe(true);
  expect(requests.map(({ url }) => url.pathname)).toEqual(['/incidents.json', '/incidents.json', path]);
});

it('refuses an ambiguous display number before any write', async () => {
  const { result, requests } = await call('swsd_assign_incident', { id: incident.number, group_name: 'Other queue' }, url => {
    if (url.pathname === '/incidents.json') return url.searchParams.get('page') === '1'
      ? json([incident], { 'X-Total-Pages': '2' }) : json([{ ...incident, id: id + 1 }], { 'X-Total-Pages': '2' });
    return json({ ...incident, group_assignee: { name: 'Other queue' } });
  });
  expect(result.isError).toBe(true);
  expect(requests.map(({ method }) => method)).toEqual(['GET', 'GET']);
});

it.each([
  ['swsd_list_incident_tasks', { incident_id: id }, '/incidents/180000007/tasks.json'],
  ['swsd_list_record_tasks', { record_type: 'problems', record_id: id }, '/problems/180000007/tasks.json'],
  ['swsd_list_hardware_warranties', { hardware_id: id }, '/hardwares/180000007/warranties.json'],
])('exposes response paging for %s', async (tool, args, collection) => {
  const { data, requests } = await call(tool as string, { ...args as Record<string, unknown>, page: 2, per_page: 1 },
    () => json([{ id: 34, name: 'Sanitized row', state: 'New' }], { 'X-Total-Pages': '3' }));
  expect(requests[0]?.url).toMatchObject({ pathname: collection, search: '?page=2&per_page=1' });
  expect(data?.pagination).toMatchObject({ page: 2, per_page: 1, next_page: 3, has_more: true });
});

it('finds a hardware warranty preview on the indicated next page', async () => {
  const { result, data, requests } = await call('swsd_delete_hardware_warranty', { hardware_id: id, warranty_id: 34 }, url =>
    url.searchParams.get('page') === '1'
      ? json([{ warranty: { id: 33, service: 'Different warranty' } }], { 'X-Total-Pages': '2' })
      : json([{ warranty: { id: 34, service: 'Sanitized warranty' } }], { 'X-Total-Pages': '2' }));
  expect(result.isError).not.toBe(true);
  expect(data?.would_delete).toMatchObject({ id: 34 });
  expect(requests.map(({ method }) => method)).toEqual(['GET', 'GET']);
});

it('does not let an unreadable stats duplicate replace a valid timestamp', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-06T00:00:00Z'));
  const { data } = await call('swsd_ticket_stats', {}, url => json([
    url.searchParams.has('updated_from')
      ? { ...incident, updated_at: 'invalid', created_at: 'invalid', state: 'Closed' }
      : incident,
  ]));
  expect(data?.totals).toMatchObject({ total: 1, open: 1 });
});

it('shows an existing SLA violation in the queue before the due time', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-04T00:00:00Z'));
  const { data } = await call('swsd_my_queue', { assigned_to_group: queue },
    () => json([{ ...incident, sla_violations: [{ name: 'First response', violation_type: 'response' }] }]));
  expect(data?.incidents).toEqual([expect.objectContaining({ risk: 'breached' })]);
});

it.each([
  ['swsd_list_changes', 'change', 'changes'], ['swsd_list_releases', 'release', 'releases'],
  ['swsd_list_mobile_devices', 'mobile', 'mobile_devices'], ['swsd_list_printers', 'printer', 'printers'],
  ['swsd_list_software_assets', 'software', 'software_assets'],
  ['swsd_list_configuration_items', 'configuration_item', 'configuration_items'],
  ['swsd_list_contracts', 'contract', 'contracts'], ['swsd_list_purchase_orders', 'purchase_order', 'purchase_orders'],
  ['swsd_list_vendors', 'vendor', 'vendors'], ['swsd_list_problems', 'problem', 'problems'],
  ['swsd_search_solutions', 'solution', 'solutions'], ['swsd_list_catalog_items', 'catalog_item', 'items'],
])('reads the documented envelope in %s alongside existing flat rows', async (tool, key, output) => {
  const { data } = await call(tool, tool === 'swsd_search_solutions' ? { query: 'test' } : {},
    () => json([{ [key]: { id: 34, name: 'Wrapped row' } }, { id: 35, name: 'Flat row' }]));
  expect(data?.[output]).toEqual([expect.objectContaining({ id: 34 }), expect.objectContaining({ id: 35 })]);
});

it('visits explicit custom-field continuation pages before reporting an exact total', async () => {
  const { data, requests } = await call('swsd_describe_custom_fields', {}, url => {
    const page = Number(url.searchParams.get('page'));
    return json([{ id: page, name: 'Custom field ' + String(page), type: 'Text', active: true }],
      { 'X-Total-Pages': '2' });
  });
  expect(requests.map(({ url }) => url.searchParams.get('page'))).toEqual(['1', '2']);
  expect(data?.pagination).toMatchObject({ total: 2 });
});

it('reports a partial calendar when SWSD advertises a gap in continuation', async () => {
  const { data, requests } = await call('swsd_change_calendar', { kinds: ['change'] }, () =>
    json([{ id: 25, name: 'Change without schedule' }],
      { Link: '</changes.json?page=3>; rel="next"' }));
  expect(requests).toHaveLength(1);
  expect(data?.scan).toMatchObject({ truncated: true, pages_fetched: { change: 1 } });
});

it('reports a truncated stats scan instead of skipping a missing date-stream page', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-06T00:00:00Z'));
  const { data, requests } = await call('swsd_ticket_stats', {}, url =>
    json([incident], url.searchParams.has('created_from')
      ? { Link: '</incidents.json?page=3>; rel="next"' } : undefined));
  expect(requests).toHaveLength(2);
  expect(data?.scan).toMatchObject({ pages_scanned: 2, truncated: true });
});

it('#257 rejects an ignored assignment before scoped text could hide the contradictory row', async () => {
  const { result, data } = await call('swsd_list_incidents', { assigned_to_group: queue, query: 'Adobe' }, url =>
    party(url) ?? json([incident, { ...incident, id: id + 1, name: 'Unrelated', group_assignee: { id: queue + 1 } }]));
  expect(result.isError).toBe(true);
  expect(data).toBeUndefined();
});

it('#259 rejects a repeated directory page before calling the matches exact', async () => {
  const { result, data, requests } = await call('swsd_list_groups', { query: 'desk' },
    () => json([{ id: queue, name: 'Help Desk' }], { 'X-Total-Pages': '2', 'X-Per-Page': '1' }));
  expect(result.isError).toBe(true);
  expect(data).toBeUndefined();
  expect(requests).toHaveLength(2);
});

it('#259 uses only exact email on the wire when user query and email are combined', async () => {
  const { data, requests } = await call('swsd_list_users', { query: 'OPER', email }, () =>
    json([{ user: { id: 54, name: 'Operator', email } }], { 'X-Total-Count': '1' }));
  expect(requests[0]?.url.searchParams.get('email')).toBe(email);
  expect(requests[0]?.url.searchParams.has('query')).toBe(false);
  expect(data?.pagination).toMatchObject({ total_scope: 'upstream', matched_total: 1 });
});

it('#261 applies any and all to raw scoped fields and preserves empty-page continuation', async () => {
  const rows = [incident,
    { ...incident, id: id + 1, number: 405, name: 'Unrelated', description: '<p>Elsewhere</p>' }];
  for (const query_match of ['any', 'all']) {
    const { data, requests } = await call('swsd_list_incidents', {
      states: ['Assigned'], query: 'adobe 405', query_match, page: 2,
    }, () => json(rows, { 'X-Total-Pages': '3', 'X-Total-Count': '6', 'X-Per-Page': '2' }));
    expect(requests[0]?.url.searchParams.has('query')).toBe(false);
    expect(data?.incidents).toHaveLength(query_match === 'any' ? 2 : 0);
    expect(data?.pagination).toMatchObject({ matched_total: null, next_page: 3 });
    expect(data?.scan).toMatchObject({ candidates_scanned: 2, client_filter_applied: true });
  }
  const blank = await call('swsd_list_incidents', { query: '', query_match: 'all' }, () => json([]));
  expect(blank.requests[0]?.url.searchParams.has('query')).toBe(false);
  expect(blank.data?.applied_filters).toEqual({});
  const operatorOnly = await call('swsd_list_incidents', { query: '"AND" or', query_match: 'all' }, () => json([]));
  expect(operatorOnly.result.isError).toBe(true);
  expect(operatorOnly.requests).toHaveLength(0);
});

it.each([
  ['swsd_create_incident', { name: 'New', group_name: 'Help Desk' }],
  ['swsd_update_incident', { id: 304, cc: [email] }],
  ['swsd_assign_incident', { id: 304, group_name: 'Help Desk' }],
  ['swsd_link_records_to_incident', { incident_id: 304, problem_number: 11 }],
  ['swsd_link_solution_to_incident', { incident_id: 304, solution_id: 26 }],
])('#262 blocks %s before any dependency call in disabled mode', async (name, args) => {
  const { result, requests } = await call(name as string, args as Record<string, unknown>, () => json(incident), 'disabled');
  expect(result.isError).toBe(true);
  expect(requests).toHaveLength(0);
});

it('#262 sends a single full CC replacement and verifies an incomplete PUT response by reading back', async () => {
  let cc = ['Name <operator@example.test>', 'remove@example.test'];
  const { result, data, requests } = await call('swsd_update_incident', {
    id, cc: ['added@example.test'], cc_remove: ['remove@example.test'],
  }, (_url, init) => {
    if (init?.method === 'PUT') {
      cc = JSON.parse(String(init.body)).incident.cc;
      return json({ id });
    }
    return json({ ...incident, cc });
  });
  expect(result.isError).not.toBe(true);
  expect(requests.map(({ method }) => method)).toEqual(['GET', 'GET', 'PUT', 'GET']);
  expect(cc).toEqual([email, 'added@example.test']);
  expect(data?.changed_fields).toEqual(['cc']);
});

it('#262 cancels a CC edit if the snapshot drifts and keeps other fields out of the wire', async () => {
  let reads = 0;
  const { result, requests } = await call('swsd_update_incident', { id, cc: [email], name: 'New title' },
    () => json({ ...incident, cc: reads++ ? ['external@example.test'] : [] }));
  expect(result.isError).toBe(true);
  expect(requests.map(({ method }) => method)).toEqual(['GET', 'GET']);
});

it('#262 refuses a problem swap, self-link, and unknown asset type before any mutation', async () => {
  for (const [args, prior] of [
    [{ problem_number: 18 }, { problems: [{ number: 17 }] }],
    [{ related_incident_numbers: [304] }, { incidents: [] }],
    [{ hardware_ids: [22] }, { assets: [{ id: 12, href: '/mobiles/12' }] }],
  ] as const) {
    const { result, requests } = await call('swsd_link_records_to_incident', { incident_id: id, ...args },
      () => json({ ...incident, ...prior }));
    expect(result.isError).toBe(true);
    expect(requests.map(({ method }) => method)).toEqual(['GET']);
  }
});

it('#262 merges, verifies, and reports exactly the changed link sets', async () => {
  const existing = { changes: [{ number: 23 }], assets: [{ id: 12, href: '/hardwares/12' }], problems: [{ number: 17 }] };
  const { result, data, requests } = await call('swsd_link_records_to_incident',
    { incident_id: id, change_numbers: [23, 26, 26], hardware_ids: [22], problem_number: 17 },
    (_url, init) => init?.method === 'PUT' ? json({
      ...incident, ...existing, changes: [...existing.changes, { number: 26 }],
      assets: [...existing.assets, { id: 22, href: '/hardwares/22' }],
    }) : json({ ...incident, ...existing }));
  expect(result.isError).not.toBe(true);
  expect(requests.map(({ method }) => method)).toEqual(['GET', 'GET', 'PUT']);
  expect(JSON.parse(String(requests.at(-1)?.body))).toEqual({ incident: {
    changes: [{ number: 23 }, { number: 26 }], assets: [{ id: 12 }, { id: 22 }],
  } });
  expect(data).toMatchObject({ added: { change_numbers: [26], hardware_ids: [22] },
    already_linked: { change_numbers: [23], problem_number: [17] } });
});

it('#262 skips the link mutation when all requested records are linked', async () => {
  const { result, data, requests } = await call('swsd_link_records_to_incident',
    { incident_id: id, change_numbers: [23] }, () => json({ ...incident, changes: [{ number: 23 }] }));
  expect(result.isError).not.toBe(true);
  expect(data).toMatchObject({ added: { change_numbers: [] }, already_linked: { change_numbers: [23] } });
  expect(requests.map(({ method }) => method)).toEqual(['GET']);
});

it('#262 serializes overlapping CC merges for one authenticated incident', async () => {
  let cc = [email];
  const { result, concurrent, requests } = await call('swsd_update_incident', {
    id, cc: ['first@example.test'],
  }, (_url, init) => {
    if (init?.method === 'PUT') cc = JSON.parse(String(init.body)).incident.cc;
    return json({ ...incident, cc });
  }, undefined, { id, cc: ['second@example.test'] });
  expect(result.isError).not.toBe(true);
  expect(concurrent?.isError).not.toBe(true);
  expect(new Set(cc)).toEqual(new Set([email, 'first@example.test', 'second@example.test']));
  expect(requests.map(({ method }) => method)).toEqual(['GET', 'GET', 'PUT', 'GET', 'GET', 'PUT']);
});

it('#260 matches visible text from HTML while excluding tags and scripts', async () => {
  const { data } = await call('swsd_list_incidents', { states: ['Assigned'], query: 'R&D portal', query_match: 'all' },
    () => json([
      { ...incident, description: '<p>R&amp;D&#32;Portal</p>' },
      { ...incident, id: id + 1, description: '<p title="R&amp;D">Portal</p>' },
      { ...incident, id: id + 2, description: '<p>R&amp;D</p><script>Portal</script>' },
    ]));
  expect(data?.incidents).toEqual([expect.objectContaining({ id })]);
});
