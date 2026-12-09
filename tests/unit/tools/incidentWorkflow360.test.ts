import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/client';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/client/validators/ajv';
import { McpUiToolResultNotificationSchema } from '@modelcontextprotocol/ext-apps';
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import { afterEach, expect, it, vi } from 'vitest';
import { EnvSchema, type Env } from '../../../src/config/env.js';
import { registerTools } from '../../../src/config/toolRegistry.js';
import { PaginationOutput } from '../../../src/schemas/output.js';
import { MAX_PAGE } from '../../../src/schemas/limits.js';
import { createSwsdClient } from '../../../src/swsd/client.js';
import { extractPagination } from '../../../src/swsd/pagination.js';
import { computeSlaRisk } from '../../../src/swsd/mappers/slaRisk.js';
import { makeCtx } from './_helpers/mockClient.js';
import { expectPublishedOutput } from './_helpers/publishedOutputs.js';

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
    case '/users.json': return json([{ id: 54, email, group_ids: [queue, personalGroup] }], capturedPaging(url, 1));
    case '/groups/31.json': return json({ id: queue, email, is_user: false });
    case '/groups/82.json': return json({ group: { id: personalGroup, email, is_user: true } });
    case '/requesters.json': return json([{ id: 52, description: email }], capturedPaging(url, 1));
  }
};

type Responder = (url: URL, init?: RequestInit) => Response | undefined | Promise<Response>;
const jsonSchemaValidator = new AjvJsonSchemaValidator();
async function call(
  name: string, args: Record<string, unknown>, respond: Responder, mode?: 'disabled' | 'dry-run',
  concurrentArgs?: Record<string, unknown>, nextArgs?: Record<string, unknown>, envOverrides?: Partial<Env>,
) {
  const requests: Array<{ url: URL; method?: string; body?: BodyInit | null; redirect?: RequestRedirect }> = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    requests.push({ url, method: init?.method, body: init?.body, redirect: init?.redirect });
    return await respond(url, init) ?? json([], undefined, 404);
  });
  const header = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ user_id: 54 })).toString('base64url');
  const token = [header, payload, randomUUID()].join('.');
  const env = EnvSchema.parse({
    SWSD_BASE_URL: 'https://api.samanage.com/', SWSD_RETRY_MAX_ATTEMPTS: 0, SWSD_WRITE_MODE: mode, ...envOverrides,
  });
  const swsd = createSwsdClient({ env, token });
  const server = new McpServer({ name: 'fixture', version: '0.0.0' });
  registerTools(server, { ...makeCtx(swsd), env, token, profile: 'operations' });
  const client = new Client({ name: 'fixture-client', version: '0.0.0' }, { jsonSchemaValidator });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    await client.listTools();
    const [result, concurrent] = await Promise.all([
      client.callTool({ name, arguments: args }),
      concurrentArgs && client.callTool({ name, arguments: concurrentArgs }),
    ]);
    const followUp = nextArgs && await client.callTool({ name, arguments: nextArgs });
    expectPublishedOutput(name, result, args);
    if (concurrent) expectPublishedOutput(name, concurrent, concurrentArgs);
    if (followUp) expectPublishedOutput(name, followUp, nextArgs);
    return { result, concurrent, followUp, requests, data: result.structuredContent };
  } finally {
    await client.close();
    await server.close();
  }
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const writeTaskPath = `/incidents/${id}/tasks/42.json`;
const writeTaskCollection = `/incidents/${id}/tasks.json`;
const liveCompletion = '2026-12-08T14:55:00.000-05:00';
const liveTask = { id: 42, name: 'Renamed task', completed_at: liveCompletion, completed_by: 7 };
const liveTaskDetail = (task: object) => json({
  task, task_dom_id: 'task_42', taskrow: '<tr></tr>', task_json_row: task,
  new_record: false, task_new_record: false,
});
const liveTaskPage = (rows: object[], collection = writeTaskCollection) => json(rows, {
  'x-total-count': '0', 'x-total-pages': '0', 'x-per-page': '100', 'x-current-page': '1',
  link: `<${collection}?page=1>; rel="first", <${collection}?page=0>; rel="last"`,
});

it.each(['detail', 'list', 'unavailable'] as const)('W1 reads a task back after JSON "ok" (%s)', async via => {
  const { result, data, requests } = await call('swsd_update_task',
    { incident_id: id, task_id: 42, name: liveTask.name }, (url, init) => {
      if (init?.method === 'PUT') return json('ok');
      if (url.pathname === writeTaskPath) return via === 'detail' ? liveTaskDetail(liveTask) : json({}, undefined, 404);
      if (url.pathname === writeTaskCollection) return liveTaskPage(via === 'list' ? [liveTask] : []);
    });
  expect(result.isError).toBeUndefined();
  expect(requests.map(({ method, url }) => [method, url.pathname, url.search])).toEqual([
    ['PUT', writeTaskPath, ''], ['GET', writeTaskPath, ''],
    ...(via === 'detail' ? [] : [['GET', writeTaskCollection, '?page=1&per_page=100']]),
  ]);
  if (via === 'unavailable') expect(data).toMatchObject({ acknowledged: true, task_id: 42, status: 200,
    warning: expect.stringContaining('before repeating') });
  else expect(data).toMatchObject({ task: { id: 42, name: liveTask.name, completed_at: liveCompletion, completed: true, is_complete: true } });
});

it.each([
  ['swsd_update_incident', path, { id, name: 'Changed' }, 'incident', 'ok'],
  ['swsd_update_problem', `/problems/${id}.json`, { id, name: 'Changed' }, 'problem', null],
  ['swsd_update_change', `/changes/${id}.json`, { id, name: 'Changed' }, 'change', 'ok'],
  ['swsd_update_release', `/releases/${id}.json`, { id, name: 'Changed' }, 'release', null],
  ['swsd_update_comment', `/incidents/${id}/comments/42.json`, { incident_id: id, comment_id: 42, body: 'Changed' }, 'comment', 'ok'],
] as const)('W1 handles bodyless %s without repeating the write', async (tool, endpoint, args, key, ack) => {
  const row = { id: key === 'comment' ? 42 : id, name: 'Changed', body: 'Changed' };
  const { data, requests } = await call(tool, args, (url, init) => {
    if (init?.method === 'PUT') return ack === null ? new Response(null, { status: 204 }) : json(ack);
    if (key === 'comment') return json([row]);
    return json({ [key]: row });
  });
  expect(requests.map(request => request.method)).toEqual(['PUT', 'GET']);
  expect(requests[0]?.url.pathname).toBe(endpoint);
  expect(data?.[key]).toMatchObject({ id: row.id });
});

it('W1 reports an acknowledged POST with no reliable identity', async () => {
  const { data, result, requests } = await call('swsd_create_incident_task', { incident_id: id, name: 'Example task' },
    () => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
  expect(result.isError).toBeUndefined();
  expect(data).toMatchObject({ acknowledged: true, status: 200, incident_id: id });
  expect(requests.map(request => request.method)).toEqual(['POST']);
});

it.each([
  ['swsd_create_incident', { name: 'Example incident' }],
  ['swsd_create_problem', { name: 'Example problem' }],
  ['swsd_create_change', { name: 'Example change' }],
  ['swsd_create_release', { name: 'Example release' }],
  ['swsd_add_incident_comment', { incident_id: id, body: 'Example comment', notify: true }],
  ['swsd_add_record_comment', { record_type: 'problems', record_id: id, body: 'Example comment' }],
  ['swsd_create_record_task', { record_type: 'releases', record_id: id, name: 'Example task' }],
  ['swsd_log_time', { object_type: 'changes', id, name: 'Example work', minutes_parsed: 30 }],
] as const)('W1 reports %s acknowledgement without fabricating an ID', async (tool, args) => {
  const { result, data, requests } = await call(tool, args, () => json('ok', undefined, 201));
  expect(result.isError).toBeUndefined();
  expect(data).toMatchObject({ acknowledged: true, status: 201 });
  expect(requests.map(request => request.method)).toEqual(['POST']);
});

it.each([
  ['swsd_assign_incident', { id, group_name: 'Example team' }, { group_assignee: { name: 'Example team' } }],
  ['swsd_update_incident_state', { id, state: 'Closed' }, { state: 'Closed' }],
  ['swsd_update_incident', { id, custom_fields: [{ name: 'Example field', value: 'Changed' }] },
    { custom_fields_values: { custom_fields_value: [{ name: 'Example field', value: 'Changed' }] } }],
] as const)('W1 verifies %s after a bodyless PUT', async (tool, args, fields) => {
  const { result, data, requests } = await call(tool, args, (_url, init) =>
    init?.method === 'PUT' ? new Response(null, { status: 204 }) : json({ ...incident, ...fields }));
  expect(result.isError).toBeUndefined();
  expect(data?.incident).toMatchObject(fields);
  expect(requests.map(request => request.method)).toEqual(['PUT', 'GET']);
});

it.each([true, false])('W2 writes is_complete=%s and verifies the live completion timestamp', async completed => {
  const completed_at = completed ? liveCompletion : null;
  const { result, data, requests } = await call('swsd_update_task_state', { incident_id: id, task_id: 42, completed },
    (_url, init) => init?.method === 'PUT' ? json('ok') : liveTaskDetail({ ...liveTask, completed_at }));
  expect(result.isError).toBeUndefined();
  expect(JSON.parse(String(requests[0]?.body))).toEqual({ task: { is_complete: completed } });
  expect(requests.map(({ method, url }) => [method, url.pathname])).toEqual([['PUT', writeTaskPath], ['GET', writeTaskPath]]);
  expect(data?.task).toMatchObject({ id: 42, completed, completed_at });
});

it('W2 detects an acknowledged completion no-op', async () => {
  const { result } = await call('swsd_update_task_state', { incident_id: id, task_id: 42, completed: true },
    (_url, init) => init?.method === 'PUT' ? json('ok') : liveTaskDetail({ ...liveTask, completed_at: null, is_complete: true }));
  expect(result.isError).toBe(true);
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringContaining('stored completion did not match') })]);
});

it('W2 projects completion field precedence and keeps the default task list compatible', async () => {
  const rows = [liveTask, { ...liveTask, id: 43, completed_at: null },
    { ...liveTask, id: 44, state: 'Assigned' },
    { ...liveTask, id: 45, state: 'Completed', is_complete: false }];
  const base = { incident_id: id };
  const { data, followUp } = await call('swsd_list_incident_tasks', base, () => liveTaskPage(rows), undefined,
    undefined, { ...base, include_completed_at: true });
  expect(data?.tasks).toMatchObject(rows.map((row, i) => ({ id: row.id, completed: i === 0 })));
  expect(data?.tasks).not.toContainEqual(expect.objectContaining({ completed_at: expect.anything() }));
  expect(followUp?.structuredContent?.tasks).toMatchObject(rows.map(row => ({ id: row.id, completed_at: row.completed_at })));
  const detail = await call('swsd_get_incident', { id, detail_level: 'long' }, () => json({ ...incident, tasks: rows }));
  expect(detail.data?.incident).toMatchObject({ tasks: rows.map((row, i) => ({ ...row, completed: i === 0 })) });
});

it.each(['incidents', 'problems', 'changes', 'releases'])('W3 reads %s time tracks after 204 and checks name and minutes', async object_type => {
  const args = { object_type, id, time_track_id: 42, minutes_parsed: 30, name: 'Updated work' };
  const endpoint = `/${object_type}/${id}/time_tracks/42.json`;
  const readTrack = { id: 42, name: args.name, href: endpoint, minutes: 30, parent: { id }, creator: { id: 7 } };
  const { data, requests } = await call('swsd_update_time_track', args, (_url, init) =>
    init?.method === 'PUT' ? new Response(null, { status: 204 }) : json(readTrack));
  expect(data?.time_track).toMatchObject({ id: 42, name: args.name, minutes_parsed: 30, minutes: 30 });
  expect(JSON.parse(String(requests[0]?.body))).toEqual({ time_track: { name: args.name, minutes_parsed: 30 } });
  expect(requests.map(({ method, url }) => [method, url.pathname, url.search])).toEqual([['PUT', endpoint, ''], ['GET', endpoint, '']]);
  const unchanged = await call('swsd_update_time_track', args, (_url, init) => init?.method === 'PUT'
    ? new Response(null, { status: 204 }) : json({ time_track: { ...readTrack, minutes: undefined, minutes_parsed: 15 } }));
  expect(unchanged.result.isError).toBe(true);
});

it('W4 pages past full incident task pages, ends on short or empty pages and flags the bound', async () => {
  const args = { incident_id: id, per_page: 2 };
  const { data, followUp } = await call('swsd_list_incident_tasks', args,
    url => liveTaskPage(pageNumber(url) === 1 ? [liveTask, { ...liveTask, id: 43 }] : [{ ...liveTask, id: 44 }]),
    undefined, undefined, { ...args, page: 2 });
  expect(data?.pagination).toMatchObject({ has_more: true, next_page: 2 });
  expect(followUp?.structuredContent?.pagination).toMatchObject({ has_more: false });
  const empty = await call('swsd_list_incident_tasks', { ...args, page: 2 }, () => liveTaskPage([]));
  expect(empty.data).toMatchObject({ count: 0, pagination: { has_more: false } });
  const bounded = await call('swsd_list_incident_tasks', { ...args, per_page: 1, page: MAX_PAGE }, () => liveTaskPage([liveTask]));
  expect(bounded.data?.pagination).toMatchObject({ page_limit_reached: true, has_more: false });
  expect(bounded.result._meta).toMatchObject({ 'swsd/incomplete': true });
  const timeTracks = await call('swsd_list_time_tracks', { object_type: 'incidents', id },
    url => liveTaskPage([{ id: 42, name: 'Work', minutes: 30 }], url.pathname));
  expect(timeTracks.result.isError).toBe(true);
  const validTracks = await call('swsd_list_time_tracks', { object_type: 'incidents', id },
    url => json([{ id: 42, name: 'Work', minutes: 30 }], capturedPaging(url, 1)));
  expect(validTracks.data).toMatchObject({ time_tracks: [{ id: 42, minutes_parsed: 30 }], pagination: { total: 1, has_more: false } });
});

it('W4 verifies task delete preview and confirmation through the single-task endpoint', async () => {
  const args = { incident_id: id, task_id: 42 };
  const { data, followUp, requests } = await call('swsd_delete_task', args, (_url, init) =>
    init?.method === 'DELETE' ? json(liveTask) : liveTaskDetail(liveTask),
  undefined, undefined, { ...args, confirm: true, confirm_id: 42 });
  expect(data?.would_delete).toMatchObject({ id: 42, is_complete: true });
  expect(followUp?.structuredContent?.deleted).toBe(true);
  expect(requests.map(({ method, url }) => [method, url.pathname])).toEqual([
    ['GET', writeTaskPath], ['GET', writeTaskPath], ['DELETE', writeTaskPath],
  ]);
});

it.each([
  ['swsd_create_incident_task', '2026-12-16T15:00:00Z', '2026-12-16T22:00:00.000-05:00', false],
  ['swsd_update_task', '2026-12-16T15:00:00-05:00', '2026-12-17T03:00:00.000-05:00', false],
  ['swsd_create_incident_task', '2026-12-16', '2026-12-16T12:00:00.000-05:00', false],
  ['swsd_update_task', '2026-12-16', '2026-12-16T12:00:00.000-05:00', false],
  ['swsd_create_incident_task', '2026-12-16', '2026-12-17T03:00:00.000-05:00', true],
  ['swsd_update_task', '2026-12-16T15:00:00Z', '2026-12-16T10:00:00.000-05:00', false],
] as const)('W5 %s reads due_at %s back as %s (mismatch=%s)', async (tool, due_at, stored, mismatch) => {
  const create = tool === 'swsd_create_incident_task';
  const { data, requests, result } = await call(tool, { incident_id: id, name: 'Task', assignee_email: email, due_at, ...(!create && { task_id: 42 }) },
    (_url, init) => init?.method === 'GET' ? liveTaskPage([{ ...liveTask, name: 'Task', assignee: { email }, due_at: stored }])
      : json(create ? { ...liveTask, due_at } : 'ok'));
  expect(requests.map(({ method, url }) => [method, url.pathname])).toEqual([
    [create ? 'POST' : 'PUT', create ? writeTaskCollection : writeTaskPath], ['GET', writeTaskCollection],
  ]);
  expect(JSON.parse(String(requests[0]?.body)).task.due_at).toBe(due_at);
  expect(Boolean(result.isError)).toBe(mismatch);
  if (mismatch) {
    expect(data).toMatchObject({ id: 42, task_id: 42, incident_id: id, mismatched_fields: ['due_at'],
      ...(create && { created: true }) });
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining(create ? 'SWSD created task 42' : 'update to Task 42') });
  } else {
    expect(data?.task).toMatchObject({ name: 'Task', assignee: { email }, due_at: stored });
    expect(data?.warnings).toEqual(due_at.includes('T') ? [expect.stringContaining(stored)] : undefined);
    if (due_at.includes('T')) expect(data?.warnings).toEqual([expect.stringContaining(due_at)]);
  }
});

it.each(['swsd_create_incident_task', 'swsd_update_task'])('returns an unverified due time from the %s receipt when the list has the wrong task', async tool => {
  const due_at = '2026-12-16T15:00:00Z';
  const task = { id: 42, name: 'Task', state: 'New', due_at };
  const update = tool === 'swsd_update_task';
  const { requests, result, data } = await call(tool, { incident_id: id, name: task.name, due_at, ...(update && { task_id: task.id }) },
    (_url, init) => init?.method === 'GET' ? liveTaskPage([{ ...task, id: 43, due_at: '2026-12-16T22:00:00.000-05:00' }])
      : json({ task }));
  expect(requests.map(({ method, url }) => [method, url.pathname])).toEqual([
    [update ? 'PUT' : 'POST', update ? writeTaskPath : writeTaskCollection], ['GET', writeTaskCollection],
  ]);
  expect(result.isError).toBeUndefined();
  expect(data).toMatchObject({ task, task_id: 42, incident_id: id, verified: false,
    warning: expect.stringContaining(`unverified: ${due_at}`), warnings: [expect.stringContaining(`unverified: ${due_at}`)] });
  expect(data?.changed_fields).toBeUndefined();
});

const liveAttachments = [{ id: 51, filename: 'example.png' }, { id: 52, filename: 'example.txt' }];

it('W6 rechecks attachment membership against parent detail and never uses the always-204 GET', async () => {
  const args = { object_type: 'incidents', id, attachment_id: 51 };
  const { data, followUp, requests } = await call('swsd_delete_attachment', args, (url, init) => {
    if (url.pathname === path) return json({ incident: { ...incident, attachments: liveAttachments } });
    return init?.method === 'DELETE' ? json({ id: 51 }) : new Response(null, { status: 204 });
  }, undefined, undefined, { ...args, confirm: true, confirm_id: 51 });
  expect(data?.would_delete).toMatchObject({ id: 51, parent: { type: 'incidents', id } });
  expect(followUp?.structuredContent?.deleted).toBe(true);
  expect(requests.map(({ method, url }) => [method, url.pathname, url.search])).toEqual([
    ['GET', path, '?layout=long'], ['GET', path, '?layout=long'], ['DELETE', '/attachments/51.json', ''],
  ]);
});

it('W6 blocks incident cleanup when the attachment list is missing', async () => {
  const args = { id, delete_attachments: true };
  const { data, followUp, requests } = await call('swsd_delete_incident', args, () => json(incident),
    undefined, undefined, { ...args, confirm: true, confirm_id: id });
  expect(data).toMatchObject({ attachment_count: null, delete_attachments: true });
  expect(followUp?.isError).toBe(true);
  expect(requests.map(request => request.method)).toEqual(['GET', 'GET']);
});

it.each(['wrong attachment', 'wrong parent', 'missing list', 'wrong confirmation', 'dry-run', 'disabled'] as const)(
  'W6 sends no DELETE for %s', async scenario => {
    const args = { object_type: 'problems', id, attachment_id: 51, confirm: true,
      confirm_id: scenario === 'wrong confirmation' ? 52 : 51 };
    const mode = scenario === 'dry-run' || scenario === 'disabled' ? scenario : undefined;
    const { result, requests } = await call('swsd_delete_attachment', args, () => json({ problem: {
      id: scenario === 'wrong parent' ? id + 1 : id,
      ...(scenario !== 'missing list' && { attachments: scenario === 'wrong attachment' ? [liveAttachments[1]] : liveAttachments }),
    } }), mode);
    expect(requests.map(({ method, url }) => [method, url.pathname])).toEqual(
      scenario === 'disabled' ? [] : [['GET', `/problems/${id}.json`]]);
    const success = scenario === 'dry-run' || scenario === 'wrong confirmation';
    expect(Boolean(result.isError)).toBe(!success);
  },
);

it.each(['preserve', 'delete', 'partial failure'] as const)('W6 handles incident attachments on confirmed delete (%s)', async scenario => {
  const args = { id, ...(scenario !== 'preserve' && { delete_attachments: true }) };
  const { data, result, followUp, requests } = await call('swsd_delete_incident', args, (url, init) => {
    if (init?.method !== 'DELETE') return json({ ...incident, attachments: liveAttachments });
    if (url.pathname === path) return json({ deleted_ids: [id] });
    if (scenario === 'partial failure' && url.pathname.endsWith('/52.json')) return json({}, undefined, 403);
    return json({ id: Number(url.pathname.match(/\d+/)?.[0]) });
  }, undefined, undefined, { ...args, confirm: true, confirm_id: id, confirm_attachment_ids: [52, 51] });
  expect(data).toMatchObject({ confirmation_required: true, attachment_count: 2 });
  if (scenario === 'preserve') expect(result.content).toMatchObject([{ text: expect.stringContaining('leaves attachments behind') }]);
  expect(requests.filter(({ method }) => method === 'DELETE').map(({ url }) => url.pathname)).toEqual([
    ...(scenario === 'preserve' ? [] : ['/attachments/51.json', '/attachments/52.json']),
    ...(scenario === 'partial failure' ? [] : [path]),
  ]);
  expect(followUp?.structuredContent?.deleted).toBe(scenario !== 'partial failure');
  if (scenario !== 'preserve') expect(followUp?.structuredContent?.attachment_results).toMatchObject([
    { id: 51, deleted: true }, { id: 52, deleted: scenario !== 'partial failure' },
  ]);
});

function capturedPaging(url: URL, total: number, linkPath = url.pathname): HeadersInit {
  const size = Number(url.searchParams.get('per_page'));
  const page = Number(url.searchParams.get('page'));
  const pages = Math.ceil(total / size);
  const link = (relation: string, target: number) => {
    const destination = new URL(url);
    destination.pathname = linkPath;
    destination.searchParams.set('page', String(target));
    return `<${destination.href}>; rel="${relation}"`;
  };
  return {
    'x-total-count': String(total), 'x-total-pages': String(pages),
    'x-per-page': String(size), 'x-current-page': String(page),
    link: pages === 0 ? [link('first', 1), ...(page === 1 && linkPath.includes('/users') ? [link('prev', 0)] : []), link('last', 0)].join(', ') : [
      link('first', 1), ...(page > 1 ? [link('prev', page - 1)] : []),
      ...(page < pages ? [link('next', page + 1)] : []), link('last', pages),
    ].join(', '),
  };
}

const liveEmail = 'operator@example.com';
const liveUser = { id: 54, email: liveEmail, name: 'Example operator', role: { name: 'Example role' }, group_ids: [queue, personalGroup] };
const livePersonalGroup = { ...liveUser, group_id: personalGroup, is_user: true };
const liveTeam = { id: queue, name: 'Example team', is_user: false, disabled: false, memberships: [] };
const liveIncident = { ...incident, assignee: livePersonalGroup };

function liveParty(url: URL) {
  switch (url.pathname) {
    case '/users.json': return json([liveUser], capturedPaging(url, 1, '/setup/users.json'));
    case '/users/54.json': return json(liveUser);
    case '/groups/31.json': return json(liveTeam);
    case '/groups/82.json': return json(livePersonalGroup);
  }
}

function callCoverage(args: Record<string, unknown>, respond: Responder) {
  return call('swsd_ticket_stats', { result_format: 'coverage', ...args }, respond);
}

it('R2-1 returns the original strict stats fields by default and an actionable error for a capped scan', async () => {
  const empty = await call('swsd_ticket_stats', {}, url => json([], capturedPaging(url, 0)));
  expect(empty.result.isError).toBeUndefined();
  expect(empty.data).toEqual({
    window: { from: expect.any(String), to: expect.any(String) },
    totals: { total: 0, open: 0, resolved_in_window: 0, created_in_window: 0, breached: 0, unassigned: 0 },
    by_state: [], by_priority: [], by_assignee: [], by_category: [], median_resolution_hours: null,
    scan: { pages_scanned: 2, truncated: false },
  });
  const capped = await call('swsd_ticket_stats', { max_pages: 1 }, url => json([], capturedPaging(url, 0)));
  expect(capped.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('result_format=coverage') }] });
  expect(capped.data).toBeUndefined();
});

it.each(['roles', 'categories', 'sites', 'departments', 'groups'])('R2-L1 reads a short headerless unpaged %s collection', async resource => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ id: i + 1, name: i === 7 ? 'Admin' : 'Example' }));
  const native = resource === 'sites' || resource === 'departments';
  const { requests, data } = await call('swsd_list_' + resource, { query: 'dmin', per_page: 100 }, url =>
    json(resource === 'categories' || pageNumber(url) === 1 ? (native ? rows.slice(-1) : rows) : []));
  expect(data?.[resource]).toHaveLength(1);
  expect(data?.pagination).toMatchObject({ total: 1, has_more: false });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual(resource === 'roles' ? [1] : [1, 2]);
});

it.each(['categories', 'groups'])('checks later short headerless %s pages before reporting the match total', async resource => {
  const { requests, data } = await call(`swsd_list_${resource}`, { query: 'late' }, url => {
    const page = pageNumber(url);
    return json(page < 3 ? [{ id: page, name: page === 1 ? 'Early entry' : 'Late entry' }] : []);
  });
  expect(data).toMatchObject({ [resource]: [{ id: 2 }], pagination: { total: 1, has_more: false } });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([1, 2, 3]);
});

it('R2-L1 treats an oversized repeated headerless role page as the complete collection', async () => {
  const rows = Array.from({ length: 101 }, (_, i) => ({ id: i + 1, name: 'Example role' }));
  const { data, requests } = await call('swsd_list_roles', { query: 'role', page: 2, per_page: 100 }, () => json(rows));
  expect(data?.roles).toEqual([{ id: 101, name: 'Example role' }]);
  expect(data?.pagination).toMatchObject({ total: 101, has_more: false });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([1, 2]);
});

it('R2-3 follows local directory page boundaries through an oversized upstream page and a short tail', async () => {
  const found: number[] = [];
  let page = 1;
  for (let i = 0; i < 4; i++) {
    const { data } = await call('swsd_list_roles', { page, per_page: 2 }, url => {
      const start = (pageNumber(url) - 1) * 3;
      return json(Array.from({ length: Math.max(0, Math.min(3, 7 - start)) }, (_, j) => ({
        id: start + j + 1, name: 'Example role',
      })));
    });
    found.push(...(data?.roles as Array<{ id: number }>).map(row => row.id));
    const pagination = data?.pagination as { next_page?: number; has_more: boolean };
    if (!pagination.has_more) break;
    expect(pagination.next_page).toBe(page + 1);
    page = pagination.next_page!;
  }
  expect(found).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

function positionedDirectory(total: number, linkPath?: string): Responder {
  return url => {
    const size = Number(url.searchParams.get('per_page'));
    const offset = (pageNumber(url) - 1) * size;
    const rows = Array.from({ length: Math.max(0, Math.min(size, total - offset)) }, (_, i) => ({
      id: offset + i + 1, name: `Example entry ${offset + i + 1}`,
    }));
    return json(rows, capturedPaging(url, total, linkPath));
  };
}

it('browses 10,001 distinct header-paginated categories above the search ceiling', async () => {
  const { requests, data } = await call('swsd_list_categories', { page: 2 }, positionedDirectory(10_001));
  expect((data?.categories as { id: number }[]).map(row => row.id)).toEqual(Array.from({ length: 25 }, (_, i) => i + 26));
  expect(data?.pagination).toMatchObject({ total: 10_001, next_page: 3 });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([2, 401]);
});

it.each([true, false])('proves deep group offsets with a bounded tail read (current header=%s)', async current => {
  const wire = positionedDirectory(2_744, '/setup/groups.json');
  const respond: Responder = url => {
    const response = wire(url)!;
    if (!current) response.headers.delete('x-current-page');
    return response;
  };
  const { requests, data, followUp } = await call('swsd_list_groups', { page: 100 }, respond,
    undefined, undefined, { page: 101 });
  const tail = await call('swsd_list_groups', { page: 110 }, respond);
  expect(requests.map(decoded)).toEqual([getPage('/groups.json', 100, 25), getPage('/groups.json', 110, 25),
    getPage('/groups.json', 101, 25), getPage('/groups.json', 110, 25)]);
  expect(tail.requests.map(decoded)).toEqual([getPage('/groups.json', 110, 25)]);
  for (const [page, start, size, value] of [[100, 2476, 25, data], [101, 2501, 25, followUp?.structuredContent],
    [110, 2726, 19, tail.data]] as const) {
    expect((value?.groups as { id: number }[]).map(row => row.id)).toEqual(Array.from({ length: size }, (_, i) => start + i));
    expect(value?.pagination).toMatchObject({ page, per_page: 25, total: 2_744, has_more: page < 110 });
    expect(PaginationOutput.parse(value?.pagination).next_page).toBe(page < 110 ? page + 1 : undefined);
  }
});

it('preserves caller offsets when positioned directory pages have a short middle and oversized tail', async () => {
  const respond: Responder = url => json(([[1, 2, 3], [4, 5], [6, 7, 8]][pageNumber(url) - 1] ?? [])
    .map(id => ({ id, name: `Example category ${id}` })), capturedPaging(url, 8));
  const { data, followUp, requests } = await call('swsd_list_categories', { page: 2, per_page: 3 }, respond,
    undefined, undefined, { page: 3, per_page: 3 });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([2, 1, 3, 3, 1, 2]);
  for (const [value, ids] of [[data, [4, 5, 6]], [followUp?.structuredContent, [7, 8]]] as const) {
    expect((value?.categories as { id: number }[]).map(row => row.id)).toEqual(ids);
    expect(value?.pagination).toMatchObject({ total: 8, has_more: ids.length === 3 });
  }
});

it.each([
  { name: 'swsd_list_users', headers: { 'x-current-page': '1', 'x-total-pages': '2' }, page: 2 },
  { name: 'swsd_list_hardware_assets', headers: { Link: '<?page=3>; rel="next"' }, page: 1 },
])('R2-5 rejects contradictory direct pagination from $name', async ({ name, headers, page }) => {
  const { result, requests } = await call(name, { page }, () => json([{ id: 1, name: 'Example' }], headers as HeadersInit));
  expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/contradictory pagination/) }] });
  expect(requests).toHaveLength(1);
});

it.each([{}, { state: ['Open'] }])('R2-6 keeps headerless problem counts unknown and continues (%j)', async filter => {
  const respond: Responder = url => json(pageNumber(url) < 3 ? [{ id: pageNumber(url), state: 'Open', name: 'Example' }] : []);
  for (const page of [1, 2]) {
    const { data } = await call('swsd_list_problems', { ...filter, page, per_page: 100 }, respond);
    expect(data?.problems).toEqual([expect.objectContaining({ id: page })]);
    expect(data?.pagination).toMatchObject({ matched_total: null, has_more: true, next_page: page + 1 });
  }
});

it('R2-6 finds an exact user on the next short headerless page and verifies exhaustion', async () => {
  const { requests, data } = await call('swsd_list_incidents', { assignee_email: liveEmail }, url => {
    if (url.pathname !== '/users.json') return liveParty(url) ?? json([liveIncident], capturedPaging(url, 1));
    if (pageNumber(url) === 1) return json([{ ...liveUser, id: 55, email: 'other@example.test' }]);
    return json(pageNumber(url) === 2 ? [liveUser] : []);
  });
  expect(data?.incidents).toHaveLength(1);
  expect(requests.filter(({ url }) => url.pathname === '/users.json').map(({ url }) => pageNumber(url))).toEqual([1, 2, 3]);
});

it.each(['swsd_list_incidents', 'swsd_list_tasks'])('R2-7 rejects the wrong embedded user ID after resolving the group (%s)', async name => {
  const assignee = { ...livePersonalGroup, id: 55 };
  const { result } = await call(name, { assignee_email: liveEmail }, url =>
    liveParty(url) ?? json([{ ...liveIncident, assignee }], capturedPaging(url, 1)));
  expect(result.isError).toBe(true);
});

it.each(['swsd_list_incidents', 'swsd_list_my_incidents', 'swsd_my_queue'])('R2-15 passes terminal partial-page evidence to the shared widget from %s', async name => {
  const args = name === 'swsd_list_my_incidents' ? { role: 'assignee' } : { assignee_email: liveEmail };
  const { result, data } = await call(name, args, url => liveParty(url) ?? json([liveIncident, liveIncident], capturedPaging(url, 2)));
  const notification = McpUiToolResultNotificationSchema.parse({ method: 'ui/notifications/tool-result', params: result });
  expect(notification.params._meta).toMatchObject({ 'swsd/incomplete': true });
  expect(data?.scan).toMatchObject({ unscanned_candidates_remain: false });
  expect(data?.scan).not.toHaveProperty('incomplete');
  expect(data?.incidents).toHaveLength(1);
});

it.each([
  { status: 429, body: {} },
  { status: 404, body: {} },
  { status: 200, body: {} },
  { status: 200, body: { id: 32, is_user: false } },
  { status: 200, body: { id: 31, is_user: true } },
])('R2-8 reports an acknowledged group creation when verification fails (%j)', async ({ status, body }) => {
  const { result, requests } = await call('swsd_create_group', { name: 'Example team' }, (_url, request) =>
    request?.method === 'POST' ? json({ id: 31, name: 'Example team' }, undefined, 201) : json(body, undefined, status));
  expect(requests.map(({ method, url }) => [method, url.pathname])).toEqual([['POST', '/groups.json'], ['GET', '/groups/31.json']]);
  expect(result).toMatchObject({ isError: true, structuredContent: { created: true, id: 31, group_id: 31 },
    content: [{ text: expect.stringMatching(/SWSD created group 31[\s\S]*Retry verification only/) }] });
});

it('recovers an acknowledged group creation using the exact identity read in its hint', async () => {
  const write = await call('swsd_create_group', { name: liveTeam.name }, (_url, request) =>
    request?.method === 'POST' ? json({ id: liveTeam.id, name: liveTeam.name }, undefined, 201) : json({}, undefined, 429));
  expect(write.result.isError).toBe(true);
  expect(write.requests.map(({ method }) => method)).toEqual(['POST', 'GET']);
  const hint = write.result.content[0];
  expect(hint).toMatchObject({ type: 'text' });
  if (hint?.type !== 'text') throw new Error('Expected a text verification hint');
  const instruction = /with (swsd_get_group) (\{[^}]+\})/.exec(hint.text);
  expect(instruction).not.toBeNull();
  const [, tool, args] = instruction!;
  expect(hint.text).toContain('Verify that group.id is 31 and group.is_user is false');
  const verification = await call(tool!, JSON.parse(args!), () => json(liveTeam));
  expect(verification.requests.map(({ method, url }) => [method, url.pathname])).toEqual([['GET', '/groups/31.json']]);
  expect(verification.data?.group).toMatchObject({ id: liveTeam.id, is_user: false });
});

it.each(['31', '1e2'])('rejects an additional membership with duplicate or unreadable wire ID %s', async membershipId => {
  const team = { ...liveTeam, memberships: [
    { id: 31, user: { id: 54, name: 'First member' } },
    { id: membershipId, user: { id: 55, name: 'Second member' } },
  ] };
  const detail = await call('swsd_get_group', { id: liveTeam.id }, () => json(team));
  expect(detail.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('group memberships') }] });
  const browse = await call('swsd_list_groups', {}, url => json([team], capturedPaging(url, 1)));
  expect(browse.data?.groups).toEqual([expect.objectContaining({ id: liveTeam.id })]);
  expect((browse.data?.groups as object[])[0]).not.toHaveProperty('member_count');
});

it('counts eligible group memberships and preserves the two identities', async () => {
  const team = { ...liveTeam, memberships: [
    { id: '7', user: { id: '54', name: 'First member' } },
    { id: 8, user: 'Second member' },
    { is_user: false },
  ] };
  const { data } = await call('swsd_get_group', { id: liveTeam.id }, () => json(team));
  expect(data?.group).toMatchObject({ member_count: 2, members: [
    { membership_id: 7, id: 54, name: 'First member' }, { membership_id: 8, name: 'Second member' },
  ] });
});

it.each([
  ['swsd_list_problems', 'problems', 'problem'],
  ['swsd_list_catalog_items', 'catalog_items', 'catalog_item'],
  ['swsd_search_solutions', 'solutions', 'solution'],
])('R2-9 verifies hydrated text before reporting an exact zero (%s)', async (name, collection, key) => {
  const row = { id: 1, name: 'Example record' };
  for (const [description, expected] of [[undefined, null], [{ bad: true }, null], ['', 0], [null, 0], ['<b>Needle</b>', 1]] as const) {
    const { result, data, requests } = await call(name, { query: 'needle' }, url => url.pathname === `/${collection}.json`
      ? json([row], capturedPaging(url, 1)) : json({ [key]: { ...row, description } }));
    expect(requests.map(({ url }) => url.pathname)).toEqual([`/${collection}.json`, `/${collection}/1.json`]);
    if (expected === null) expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('readable title or description') }] });
    else expect(data?.pagination).toMatchObject(name === 'swsd_search_solutions' ? { total: expected } : { matched_total: expected });
  }
});

it.each([
  ['swsd_list_problems', 'problems', 'problem', 'problems'],
  ['swsd_list_catalog_items', 'catalog_items', 'catalog_item', 'items'],
  ['swsd_search_solutions', 'solutions', 'solution', 'solutions'],
])('hydrates an absent title before excluding a search result from %s', async (name, collection, key, keyOut) => {
  for (const title of ['Needle', undefined]) {
    const { data, result, requests } = await call(name, { query: 'needle' }, url => url.pathname === `/${collection}.json`
      ? json([{ id: 1, description: '' }], capturedPaging(url, 1)) : json({ [key]: { id: 1, description: '', name: title } }));
    expect(requests.map(({ url }) => url.pathname)).toEqual([`/${collection}.json`, `/${collection}/1.json`]);
    if (title) expect(data?.[keyOut]).toEqual([expect.objectContaining({ id: 1, name: title })]);
    else expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('readable title') }] });
  }
});

it.each([
  ['swsd_list_problems', 'problems', 'problem', 'problems'],
  ['swsd_list_catalog_items', 'catalog_items', 'catalog_item', 'items'],
  ['swsd_search_solutions', 'solutions', 'solution', 'solutions'],
])('uses the hydrated description projection for %s', async (tool, collection, key, items) => {
  for (const [description, matches] of [['<p>Needle</p>', 1], ['', 0], [null, 0]] as const) {
    const { data, requests } = await call(tool, { query: 'needle' }, url => url.pathname === `/${collection}.json`
      ? json([{ id: 1, description_no_html: '', updated_at: '2026-11-01T00:00:00Z' }], capturedPaging(url, 1))
      : json({ [key]: { id: 1, name: 'Example entry', description, updated_at: '2026-11-02T00:00:00Z' } }));
    expect(requests.map(({ url }) => url.pathname)).toEqual([`/${collection}.json`, `/${collection}/1.json`]);
    expect(data?.[items]).toEqual(matches ? [expect.objectContaining({ id: 1 })] : []);
    expect(data?.pagination).toMatchObject(tool === 'swsd_search_solutions' ? { total: matches } : { matched_total: matches });
  }
});

it('keeps the second custom-field probe’s advertised count and continuation when restarting', async () => {
  const { result, requests } = await call('swsd_describe_custom_fields', {}, url => {
    const fields = [1, 2].map(id => ({ id, name: 'Example field', active: true }));
    if (url.searchParams.get('per_page') === '100') return json(fields, capturedPaging(url, 2));
    return pageNumber(url) === 1 ? json(fields.slice(0, 1)) : json(fields.slice(1), capturedPaging(url, 8));
  });
  expect(requests.map(({ url }) => [pageNumber(url), url.searchParams.get('per_page')])).toEqual([[1, '1'], [2, '1'], [1, '100']]);
  expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('Could not verify a complete custom field list') }] });
});

it.each(['created', 'updated'])('R2-10 downgrades the exhausted %s stream when another stream supplies a missing member', async missing => {
  const { data } = await callCoverage(statsWindow, url => {
    const rows = url.searchParams.has(missing + '_from') ? [] : [liveIncident];
    return json(rows, capturedPaging(url, rows.length));
  });
  expect(data?.scan).toMatchObject({ truncated: true, inconsistent_membership: true, [missing]: { complete: false, stop_reason: 'inconsistent' } });
  expect(data?.totals).toMatchObject({ total: null, created_in_window: missing === 'updated' ? 1 : null });
  expect(data?.scanned).toMatchObject({ counts: { total: 1 } });
});

it.each(['Open', 'Closed'])('R2-11 qualifies equally recent conflicting states, with %s arriving first', async state => {
  const { data } = await callCoverage(statsWindow, url => json([{
    ...liveIncident, state: url.searchParams.has('created_from') ? state : state === 'Open' ? 'Closed' : 'Open',
  }], capturedPaging(url, 1)));
  expect(data?.totals).toMatchObject({ total: 1, created_in_window: 1, open: null, breached: null });
  expect(data?.scanned).toMatchObject({ by_state: [{ state: 'Unknown', count: 1 }], conflicting_projections: 1 });
});

it.each([true, false])('combines readable stats fields from equally recent rows (created projection is sparse=%s)', async sparseCreated => {
  const sparse = { id, created_at: incident.created_at, updated_at: incident.updated_at };
  const resolved = { ...sparse, resolved_at: '2026-11-04T00:00:00Z', state: 'Resolved', assignee: null };
  const wire: Responder = url => json([
    url.searchParams.has('created_from') === sparseCreated ? sparse : resolved,
  ], capturedPaging(url, 1));
  const legacy = await call('swsd_ticket_stats', statsWindow, wire);
  expect(legacy.data).toMatchObject({ totals: { total: 1, open: 0, unassigned: 1, resolved_in_window: 1 }, median_resolution_hours: 24 });
  const coverage = await callCoverage(statsWindow, wire);
  expect(coverage.data).toMatchObject({
    totals: { total: 1, open: 0, unassigned: 1, resolved_in_window: 1, breached: 0 },
    scanned: { missing_resolved_at: 0, resolution_duration_samples: 1, median_resolution_hours: 24, conflicting_projections: 0 },
  });
});

it.each([false, true])('retains creation evidence from an older projection (conflicting creation=%s)', async conflict => {
  const created = { ...incident, created_at: '2026-11-02T00:00:00Z', updated_at: '2026-11-03T00:00:00Z' };
  const newer = { ...created, updated_at: '2026-11-04T00:00:00Z', state: 'Resolved',
    resolved_at: '2026-11-03T00:00:00Z', created_at: conflict ? '2026-11-02T12:00:00Z' : undefined };
  const wire: Responder = url => json([url.searchParams.has('created_from') ? created : newer], capturedPaging(url, 1));
  const coverage = await callCoverage(statsWindow, wire);
  expect(coverage.data).toMatchObject({
    totals: { total: 1, created_in_window: 1, resolved_in_window: 1 },
    scanned: { resolution_duration_samples: conflict ? 0 : 1, median_resolution_hours: conflict ? null : 24,
      conflicting_projections: conflict ? 1 : 0 },
  });
  const legacy = await call('swsd_ticket_stats', statsWindow, wire);
  if (conflict) expect(legacy.result.isError).toBe(true);
  else expect(legacy.data).toMatchObject({ median_resolution_hours: 24 });
});

it.each([
  { overdueFirst: true, violation: false }, { overdueFirst: false, violation: false },
  { overdueFirst: true, violation: true }, { overdueFirst: false, violation: true },
])('reconciles SLA deadlines independently of recorded violations (%j)', async ({ overdueFirst, violation }) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-06T00:00:00Z'));
  const wire: Responder = url => json([{
    ...incident, due_at: url.searchParams.has('created_from') === overdueFirst ? '2026-11-05T00:00:00Z' : null,
    sla_violations: violation ? [{ name: 'Response' }] : undefined,
  }], capturedPaging(url, 1));
  const coverage = await callCoverage(statsWindow, wire);
  expect(coverage.data).toMatchObject({
    totals: { total: 1, open: 1, breached: violation ? 1 : null },
    scanned: { conflicting_projections: 1, counts: { breached: violation ? 1 : 0 } },
  });
  const legacy = await call('swsd_ticket_stats', statsWindow, wire);
  if (violation) expect(legacy.data?.totals).toMatchObject({ breached: 1 });
  else expect(legacy.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('result_format=coverage') }] });
});

it.each([
  { due: 'invalid', violations: [], exact: null, missing: 1 },
  { due: undefined, violations: [], exact: null, missing: 1 },
  { due: null, violations: [], exact: 0, missing: 0 },
  { due: '2026-10-01T00:00:00Z', violations: undefined, exact: 1, missing: 1 },
  { due: 'invalid', violations: [{ name: 'Response', violation_type: 'response' }], exact: 1, missing: 1 },
])('R2-12 verifies both SLA evidence paths while qualifying missing data (%j)', async ({ due, violations, exact, missing }) => {
  const { data } = await callCoverage(statsWindow, url =>
    json([{ ...liveIncident, due_at: due, sla_violations: violations }], capturedPaging(url, 1)));
  expect(data?.totals).toMatchObject({ breached: exact });
  expect(data?.scanned).toMatchObject({ missing_sla_data: missing });
});

it.each([true, false])('keeps malformed SLA data from aborting stats (overdue=%s)', async overdue => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-06T00:00:00Z'));
  const row = { ...incident, due_at: overdue ? '2026-11-05T00:00:00Z' : null, sla_violations: {} };
  const wire: Responder = url => json([row], capturedPaging(url, 1));
  const legacy = await call('swsd_ticket_stats', statsWindow, wire);
  expect(legacy.data?.totals).toMatchObject({ total: 1, open: 1, breached: overdue ? 1 : 0 });
  expect(legacy.result._meta?.['swsd/ticketStatsMetricEvidence']).toMatchObject(
    overdue ? { resolved_in_window: 'recorded' } : { resolved_in_window: 'recorded', breached: 'lower_bound' },
  );
  const coverage = await callCoverage(statsWindow, wire);
  expect(coverage.data).toMatchObject({
    totals: { total: 1, breached: overdue ? 1 : null },
    scanned: { missing_sla_data: 1, counts: { breached: overdue ? 1 : 0 } },
  });
});

it('R2-13 rechecks a size-one repeat at size 100 and accepts exactly one unpaged field', async () => {
  const field = { id: '17', name: 'Example field', field_type_name: 'Text', active: true };
  const { data, requests } = await call('swsd_describe_custom_fields', {}, () => json([field]));
  expect(data?.pagination).toMatchObject({ total: 1 });
  expect(requests.map(({ url }) => [pageNumber(url), Number(url.searchParams.get('per_page'))])).toEqual([[1, 1], [2, 1], [1, 100], [2, 100]]);
});

it('R2-13 rejects contradictory totals on a repeated custom field page', async () => {
  const { result } = await call('swsd_describe_custom_fields', {}, url => json([{ id: 17, name: 'Example field', active: true }],
    pageNumber(url) === 1 ? { 'x-total-count': '2' } : { 'x-total-count': '1' }));
  expect(result.isError).toBe(true);
});

it.each(['100', '1e2', '0x64', 0, -1, '9007199254740992'])('R2-14 validates wire directory identity %s before counting', async id => {
  for (const resource of ['categories', 'users']) {
    const { result, data } = await call('swsd_list_' + resource, {}, url => json([{ id, name: 'Example' }], capturedPaging(url, 1)));
    if (id === '100') {
      expect(data?.[resource]).toEqual([expect.objectContaining({ id: 100 })]);
      expect(data?.pagination).toMatchObject({ total: 1 });
    } else if (resource === 'categories') expect(result.isError).toBe(true);
    else {
      expect(data?.users).toEqual([]);
      expect(data?.pagination).toMatchObject({ matched_total: null });
      expect(result._meta).toMatchObject({ 'swsd/incomplete': true });
    }
  }
});

it('R2-L2 resolves a named team on the last of 28 setup-alias directory pages', async () => {
  const { data, requests } = await callCoverage({ ...statsWindow, group: 'Example team' }, url => {
    if (url.pathname !== '/groups.json') return json([], capturedPaging(url, 0));
    const start = (pageNumber(url) - 1) * 100;
    const rows = Array.from({ length: Math.min(100, 2744 - start) }, (_, i) => ({
      id: start + i + 1, is_user: false, name: start + i === 2743 ? 'Example team' : 'Other team',
    }));
    return json(rows, capturedPaging(url, 2744, '/setup/groups.json'));
  });
  expect(data?.scope).toEqual({ assigned_to_group: 2744, group: 'Example team' });
  expect(requests.slice(0, 28).map(({ url }) => pageNumber(url))).toEqual(Array.from({ length: 28 }, (_, i) => i + 1));
  expect(requests.slice(28).map(({ url }) => url.searchParams.get('assigned_to_group[]'))).toEqual(['2744', '2744']);
});

it('R2-L3 replays the cached 404 fallback with verified task scope, pagination and parent details', async () => {
  const args = { assignee_email: liveEmail, per_page: 100 };
  const href = 'https://api.samanage.com/incidents/170000001.json';
  const { data, followUp, requests } = await call('swsd_list_tasks', args, url => {
    const person = liveParty(url);
    if (person) return person;
    if (url.pathname !== '/tasks.json') return json({}, undefined, 404);
    const start = (pageNumber(url) - 1) * 100;
    const rows = Array.from({ length: Math.min(100, 123 - start) }, (_, i) => ({
      id: start + i + 1, name: 'Example task', assignee: livePersonalGroup, completed_at: null,
      parent: { class: 'Incident', id: 170000001, href },
    }));
    return json(rows, capturedPaging(url, 123));
  }, undefined, undefined, { ...args, page: 2, result_format: 'parent_link' });
  const tasks = requests.filter(({ url }) => url.pathname.includes('/tasks'));
  expect(tasks.map(({ url }) => url.pathname)).toEqual(['/tasksv2.json', '/tasks.json', '/tasks.json']);
  for (const { url } of tasks.slice(1)) {
    expect(url.searchParams.getAll('assigned_to[]')).toEqual(['82']);
    expect(url.searchParams.has('assignee_id[]')).toBe(false);
  }
  expect(data?.tasks).toHaveLength(100);
  expect(data?.pagination).toMatchObject({ total: 123, has_more: true, next_page: 2 });
  expect(followUp?.structuredContent?.tasks).toHaveLength(23);
  expect(followUp?.structuredContent?.pagination).toMatchObject({ total: 123, has_more: false });
  expect(data?.tasks).toContainEqual({ id: 1, name: 'Example task', state: '', completed: false, parent: { type: 'incident', id: 170000001 } });
  expect(followUp?.structuredContent?.tasks).toContainEqual(expect.objectContaining({ parent: { type: 'incident', id: 170000001, href } }));
});

it('R2-L3 checks fallback states locally and rejects an unreconcilable task scope', async () => {
  const task = { id: 1, name: 'Example task', assignee: livePersonalGroup, completed_at: '2026-11-04T00:00:00Z' };
  const run = (states: string[], row: object) => call('swsd_list_tasks', { assignee_email: liveEmail, states }, url =>
    liveParty(url) ?? (url.pathname === '/tasks.json' ? json([row], capturedPaging(url, 1)) : json({}, undefined, 404)));
  const completed = await run(['Completed'], task);
  expect(completed.data?.tasks).toEqual([expect.objectContaining({ id: 1, state: 'Completed', completed: true })]);
  expect(completed.requests.at(-1)?.url.searchParams.has('state[]')).toBe(false);
  const pending = await run(['Assigned'], { ...task, completed_at: null });
  expect(pending.result.content).toEqual([expect.objectContaining({ text: expect.stringContaining('without the states filter') })]);
  const wrongUser = await run(['Completed'], { ...task, assignee: { ...livePersonalGroup, id: 55 } });
  expect(wrongUser.result.isError).toBe(true);
});

it.each([false, true])('filters state-less legacy tasks by verified completion in either row order (%s)', async reverse => {
  const task = { name: 'Example task', assignee: livePersonalGroup };
  const rows = [{ ...task, id: 1, completed_at: null }, { ...task, id: 2, completed_at: '2026-11-04T00:00:00Z' }];
  if (reverse) rows.reverse();
  const { data } = await call('swsd_list_tasks', { assignee_email: liveEmail, states: ['Completed'] }, url =>
    liveParty(url) ?? (url.pathname === '/tasks.json' ? json(rows, capturedPaging(url, rows.length)) : json({}, undefined, 404)));
  expect(data?.tasks).toEqual([expect.objectContaining({ id: 2, state: 'Completed', completed: true })]);
  expect(data?.pagination).toMatchObject({ matched_total: 1 });
});

it('rejects a legacy task with a completion timestamp and an Assigned state', async () => {
  const row = { id: 1, name: 'Example task', assignee: livePersonalGroup, state: 'Assigned', completed_at: '2026-11-04T00:00:00Z' };
  const { result } = await call('swsd_list_tasks', { assignee_email: liveEmail, states: ['Assigned'] }, url =>
    liveParty(url) ?? (url.pathname === '/tasks.json' ? json([row], capturedPaging(url, 1)) : json({}, undefined, 404)));
  expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('contradictory task state') }] });
});

it.each(['swsd_list_incidents', 'swsd_list_my_incidents', 'swsd_my_queue', 'swsd_sla_risk', 'swsd_list_tasks'])(
  'replays the users alias and user-shaped personal group through %s', async name => {
    const isMine = name === 'swsd_list_my_incidents';
    const isTask = name === 'swsd_list_tasks';
    const args = { ...(isMine ? { role: 'assignee' } : { assignee_email: liveEmail }),
      ...(isTask ? { states: ['Assigned'] } : {}) };
    const { result, requests, data } = await call(name, args, url => liveParty(url) ??
      json(isTask ? [{ id: 1, name: 'Example task', state: 'Assigned', assignee: livePersonalGroup }] : [liveIncident],
        capturedPaging(url, 1)));
    expect(result.isError).not.toBe(true);
    expect(requests.map(({ url }) => url.pathname)).toEqual([
      isMine ? '/users/54.json' : '/users.json', '/groups/31.json', '/groups/82.json',
      isTask ? '/tasksv2.json' : '/incidents.json',
    ]);
    expect(requests.filter(({ url }) => /\/(groups|users)\/\d/.test(url.pathname)).every(({ url }) => !url.search)).toBe(true);
    expect(requests.at(-1)?.url.searchParams.getAll('assigned_to[]')).toEqual([String(personalGroup)]);
    if (isTask) {
      expect(requests.at(-1)?.url.searchParams.getAll('state[]')).toEqual(['Assigned']);
      expect(data?.tasks).toEqual([expect.objectContaining({ id: 1, state: 'Assigned' })]);
    }
  },
);

it('replays exact email, browse, assignable-only and the page-zero empty users search', async () => {
  for (const args of [{ email: liveEmail }, {}, { available_for_assignment_only: true }, { query: 'example absent term' }]) {
    const empty = 'query' in args;
    const { result, requests, data } = await call('swsd_list_users', args, url => json(
      empty ? [] : [{ ...liveUser, available_for_assignment: true }],
      capturedPaging(url, empty ? 0 : 1, '/setup/users.json'),
    ));
    expect(result.isError).not.toBe(true);
    expect(requests.map(({ url }) => url.pathname)).toEqual(['/users.json']);
    expect(data?.pagination).toMatchObject({ total: empty ? 0 : 1, matched_total: empty ? 0 : 1, has_more: false });
  }
});

it('continues an alias-linked lookup using the original path and rejects a later duplicate email', async () => {
  const { result, requests } = await call('swsd_list_incidents', { assignee_email: liveEmail }, url => {
    const page = Number(url.searchParams.get('page'));
    const headers = { ...capturedPaging(url, 101, '/setup/users.json') };
    const rows = page === 1 ? [liveUser, ...Array.from({ length: 99 }, (_, i) =>
      ({ id: 100 + i, email: `other${i}@example.com` }))] : [{ ...liveUser, id: 400 }];
    return json(rows, headers);
  });
  expect(result.isError).toBe(true);
  expect(requests.map(({ url }) => [url.pathname, url.searchParams.get('email')])).toEqual([
    ['/users.json', liveEmail], ['/users.json', liveEmail],
  ]);
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringContaining('conflicting user records') })]);
});

it.each([
  { id: 55 }, { email: 'different@example.com' }, { group_id: '0' }, { group_id: 83 },
])('rejects a contradictory user-shaped personal group (%j)', async replacement => {
  const { result, requests } = await call('swsd_list_my_incidents', {}, url =>
    url.pathname === '/groups/82.json' ? json({ group: { ...livePersonalGroup, ...replacement } }) : liveParty(url));
  expect(result.isError).toBe(true);
  expect(requests.every(({ url }) => url.pathname !== '/incidents.json')).toBe(true);
});

it('rejects two personal groups for the same user and reads a personal group by its canonical ID', async () => {
  const ambiguous = await call('swsd_list_my_incidents', {}, url => {
    if (url.pathname === '/users/54.json') return json({ ...liveUser, group_ids: [82, 83] });
    if (url.pathname === '/groups/83.json') return json({ ...livePersonalGroup, group_id: 83 });
    return liveParty(url);
  });
  expect(ambiguous.result.isError).toBe(true);
  expect(ambiguous.requests.map(({ url }) => url.pathname)).toEqual(['/users/54.json', '/groups/82.json', '/groups/83.json']);
  const group = { ...livePersonalGroup, id: '54', group_id: '82' };
  const detail = await call('swsd_get_group', { id: 82, result_format: 'identity' }, () => json({ group }));
  expect(detail.data?.group).toMatchObject({ id: 82, is_user: true, user_id: 54 });
  expect(detail.data?.group).not.toHaveProperty('member_count');
  const legacy = await call('swsd_get_group', { id: 82 }, () => json({ group }));
  expect(legacy.data?.group).not.toHaveProperty('is_user');
  const groups = await call('swsd_list_groups', { query: 'example' }, url => json(
    [livePersonalGroup, { ...liveTeam, id: 54 }], capturedPaging(url, 2)), undefined, undefined, { result_format: 'identity' });
  expect(groups.data?.groups).toEqual([expect.objectContaining({ id: 82 }), expect.objectContaining({ id: 54 })]);
  expect(groups.followUp?.structuredContent?.groups).toContainEqual(expect.objectContaining({ id: 82, is_user: true, user_id: 54 }));
});

it('refuses group updates and delete confirmations for a user-backed group', async () => {
  const results = [
    await call('swsd_update_group', { id: 82, name: 'Example team' }, url => liveParty(url)),
    await call('swsd_delete_group', { id: 82, confirm: true, confirm_id: 82 }, url => liveParty(url)),
    await call('swsd_delete_group', { id: 82 }, url => liveParty(url), 'dry-run'),
  ];
  for (const { result, requests } of results) {
    expect(result.isError).toBe(true);
    expect(requests.map(({ method }) => method)).toEqual(['GET']);
  }
  const team = await call('swsd_delete_group', { id: queue }, url => liveParty(url), 'dry-run');
  expect(team.data?.would_delete).toMatchObject({ id: queue });
});

const flatCategories = Array.from({ length: 153 }, (_, i) => ({
  id: i + 1, name: i === 152 ? 'Example late subcategory' : `Category ${i + 1}`,
  default_tags: [], deleted: false, parent_id: i < 24 ? null : (i - 24) % 24 + 1, default_assignee_id: null,
}));
const wireCategories = flatCategories.map(row => ({
  ...row, children: flatCategories.filter(child => child.parent_id === row.id).map(({ id, name }) => ({ id, name })),
}));

it.each([undefined, { 'x-total-count': '153' }])('locally paginates all 153 repeated categories with preserved children (%j)', async headers => {
  const seen: number[] = [];
  for (const [page, expected] of [[1, 100], [2, 53], [3, 0]]) {
    const { data, requests } = await call('swsd_list_categories', { page, per_page: 100 }, () => json(wireCategories, headers));
    const rows = data?.categories as typeof wireCategories;
    expect(rows).toHaveLength(expected);
    seen.push(...rows.map(row => row.id));
    expect(data?.pagination).toMatchObject({ total: 153, has_more: page === 1 });
    expect(requests.map(({ url }) => pageNumber(url))).toEqual(page === 1 ? [1, 2] : page === 2 ? [2, 1] : [3, 1, 2]);
    if (page === 1) {
      expect(data?.pagination).toMatchObject({ next_page: 2 });
      expect(rows.filter(row => row.children.length)).toHaveLength(24);
    } else expect(data?.pagination).not.toHaveProperty('next_page');
  }
  expect(new Set(seen).size).toBe(153);
  const late = await call('swsd_list_categories', { query: 'late subcategory' }, () => json(wireCategories));
  expect(late.data?.categories).toEqual([expect.objectContaining({ id: 153 })]);
  expect(late.data?.pagination).toMatchObject({ total: 1 });
});

it('follows local category continuations when the upstream count-only tail is empty', async () => {
  const wire: Responder = url => json(pageNumber(url) === 1 ? wireCategories : [], { 'x-total-count': '153' });
  const args = { per_page: 100 };
  const first = await call('swsd_list_categories', args, wire);
  expect(first.data?.pagination).toMatchObject({ total: 153, has_more: true, next_page: 2 });
  const second = await call('swsd_list_categories', { ...args, page: (first.data?.pagination as { next_page: number }).next_page }, wire);
  expect(second.data?.pagination).toMatchObject({ total: 153, has_more: false });
  expect(first.data?.categories).toHaveLength(100);
  expect(second.data?.categories).toHaveLength(53);
  const returned = [first.data?.categories, second.data?.categories].flat() as Array<{ id: number }>;
  expect(returned.map(row => row.id)).toEqual(wireCategories.map(row => row.id));
  const tail = await call('swsd_list_categories', { ...args, page: 3 }, wire);
  expect(tail.data).toMatchObject({ categories: [], pagination: { total: 153, has_more: false } });
});

it.each(['categories', 'sites', 'departments', 'groups', 'roles'])(
  'follows count-only %s browse continuations across a nonempty short tail', async resource => {
    const wire: Responder = url => {
      expect(url.pathname).toBe(`/${resource}.json`);
      const ids = [[1, 2, 3], [4, 5, 6], [7]][pageNumber(url) - 1] ?? [];
      return json(ids.map(id => ({ id, name: `Entry ${id}` })), { 'x-total-count': '7' });
    };
    const returned: number[] = [];
    let page: number | undefined = 1;
    for (let callIndex = 0; callIndex < 4; callIndex++) {
      const { data } = await call(`swsd_list_${resource}`, { page, per_page: 2 }, wire);
      expect(page).toBe(callIndex + 1);
      returned.push(...(data?.[resource] as { id: number }[]).map(row => row.id));
      const pagination = data?.pagination as { has_more: boolean; next_page?: number; total?: number };
      expect(pagination.has_more).toBe(callIndex < 3);
      if (callIndex === 3) expect(pagination.total).toBe(7);
      page = pagination.next_page;
    }
    expect(returned).toEqual([1, 2, 3, 4, 5, 6, 7]);
  },
);

it('builds caller slices even when early short wire pages advertise a larger capacity', async () => {
  const wire: Responder = url => {
    const page = pageNumber(url);
    return json(page <= 3 ? [{ id: page, name: `Entry ${page}` }] : [],
      page === 1 ? { 'x-total-pages': '3', 'x-total-count': '3', 'x-per-page': '3' } : {});
  };
  for (const page of [1, 2]) {
    const { data, requests } = await call('swsd_list_categories', { page, per_page: 3 }, wire);
    expect((data?.categories as { id: number }[]).map(row => row.id)).toEqual(page === 1 ? [1, 2, 3] : []);
    expect(data?.pagination).toMatchObject({ total: 3, has_more: false });
    expect(requests.map(({ url }) => pageNumber(url))).toEqual(page === 1 ? [1, 2, 3] : [2, 1, 3]);
  }
});

it('verifies a zero-count later browse response against the beginning of the directory', async () => {
  const { result, requests } = await call('swsd_list_categories', { page: 2, per_page: 2 }, url =>
    pageNumber(url) === 1 ? json(wireCategories, { 'x-total-count': '153' }) : json([], { 'x-total-count': '0' }));
  expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('inconsistent directory pagination') }] });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([2, 1]);
});

it.each([
  ['swsd_list_groups', { query: 'Example team' }],
  ['swsd_ticket_stats', { group: 'Example team' }],
] as const)('%s rejects an overlap between explicitly numbered directory pages', async (tool, args) => {
  const { result, requests } = await call(tool, args, url => {
    const page = pageNumber(url);
    const rows = page === 3 ? [liveTeam] : [{ id: 97, name: 'Another team', is_user: false }];
    return json(rows, { 'x-current-page': String(page) });
  });
  expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('inconsistent directory pagination') }] });
  expect(requests.map(({ url }) => [url.pathname, pageNumber(url)])).toEqual([['/groups.json', 1], ['/groups.json', 2]]);
});

it.each([2, 3])('hardware browse rejects a nonempty explicit page %d beyond the population', async page => {
  const { result, requests } = await call('swsd_list_hardware_assets', { page, per_page: 1 }, () =>
    json([{ id: 42, name: 'Example hardware' }], {
      'x-current-page': String(page), 'x-total-count': String(page - 1), 'x-per-page': '1',
    }));
  expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('contradictory pagination') }] });
  expect(requests).toHaveLength(1);
});

it('rejects a repeat that conflicts with the prefetched later directory page', async () => {
  const { result, requests } = await call('swsd_list_roles', { page: 3, per_page: 2 }, url =>
    json((pageNumber(url) === 3 ? [5, 6] : [1, 2]).map(id => ({ id, name: 'Example role' }))));
  expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/inconsistent directory pagination/) }] });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([3, 1, 2]);
});

it('rejects a directory repeat whose prefetched count disagrees even when its IDs match', async () => {
  const { result, requests } = await call('swsd_list_categories', { page: 3, per_page: 100 }, url =>
    json(wireCategories, pageNumber(url) === 3 ? { 'x-total-count': '154' } : undefined));
  expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/inconsistent directory pagination/) }] });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([3, 1, 2]);
});

it.each(['swsd_list_hardware_assets', 'swsd_list_categories', 'swsd_list_users', 'swsd_list_problems'])(
  'rejects impossible terminal row counts from %s', async name => {
    for (const [page, per_page] of [[1, 4], [2, 2]]) {
      const { result } = await call(name, { page, per_page }, url => json([{ id: 1, name: 'Example' }], capturedPaging(url, 4)));
      expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(/contradictory pagination/) }] });
    }
  });

it.each(['requester_email', 'created_by_email'] as const)('walks later short requester pages for %s', async filter => {
  const { result, data, requests } = await call('swsd_list_incidents', { [filter]: email }, url => {
    if (url.pathname === '/requesters.json') {
      const page = pageNumber(url);
      return json(page === 1 ? [{ id: 51, description: 'someone@example.test' }] : page === 2 ? [{ id: 52, description: email }] : []);
    }
    expect(url.searchParams.get(filter === 'requester_email' ? 'requested_by[]' : 'created_by[]')).toBe('52');
    return json([incident], capturedPaging(url, 1));
  });
  expect(result.isError).toBeUndefined();
  expect(requests.map(({ url }) => [url.pathname, pageNumber(url)])).toEqual([
    ['/requesters.json', 1], ['/requesters.json', 2], ['/requesters.json', 3], ['/incidents.json', 1],
  ]);
  expect(data?.pagination).toMatchObject({ matched_total: 1 });
});

it.each(['swsd_list_incidents', 'swsd_list_my_incidents'])(
  'serializes a populated incident deadline using the published %s shape', async name => {
    const args = name === 'swsd_list_incidents' ? { assignee_email: liveEmail } : {};
    const { data } = await call(name, args, url => liveParty(url) ?? json([liveIncident], capturedPaging(url, 1)));
    expect(data?.incidents).toEqual([expect.objectContaining({ id: liveIncident.id })]);
    expect((data?.incidents as object[])[0]).not.toHaveProperty('due_at');
  });

it.each([
  ['swsd_list_incidents', { assigned_to_group: queue }],
  ['swsd_list_my_incidents', {}],
  ['swsd_my_queue', { assigned_to_group: queue }],
  ['swsd_list_users', {}],
  ['swsd_list_tasks', { assignee_email: liveEmail }],
] as const)('offers a continuation with an unknown total for short headerless %s pages', async (name, args) => {
  const { data, followUp } = await call(name, { ...args, per_page: 100 }, url => {
    if (url.pathname === '/users.json' && name === 'swsd_list_users') {
      return json([{ ...liveUser, id: pageNumber(url) }]);
    }
    return liveParty(url) ?? json([{ ...liveIncident, id: pageNumber(url) }]);
  }, undefined, undefined, { ...args, per_page: 100, page: 2 });
  expect(data?.pagination).toMatchObject({ next_page: 2, has_more: true, matched_total: null });
  expect(followUp?.structuredContent?.pagination).toMatchObject({ next_page: 3, has_more: true, matched_total: null });
});

it('keeps probing an SLA walk with two advancing short headerless pages', async () => {
  const { data, requests } = await call('swsd_sla_risk', { max_results: 5, per_page: 100 }, url =>
    json(pageNumber(url) < 3 ? [{ ...incident, id: pageNumber(url) }] : []));
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([1, 2, 3]);
  expect(data?.pagination).toMatchObject({ matched_total: 2, has_more: false });
  expect(data?.scan).toMatchObject({ truncated: false, matches_scanned: 2 });
});

it.each([1, 100])('verifies a complete headerless category set of %s rows', async total => {
  const { data, requests } = await call('swsd_list_categories', {}, () => json(wireCategories.slice(0, total)));
  expect(data?.pagination).toMatchObject({ total });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([1, 2]);
});

it('joins short positioned directory pages when they are inside one caller page', async () => {
  const { data, requests } = await call('swsd_list_categories', { page: 2, per_page: 100 }, url =>
    json([wireCategories.slice(0, 100), wireCategories.slice(100, 101), wireCategories.slice(101)][pageNumber(url) - 1],
      { 'x-total-count': '153', 'x-total-pages': '3' }));
  expect(data?.pagination).toMatchObject({ total: 153, has_more: false });
  expect((data?.categories as Array<{ id: number }>).map(row => row.id)).toEqual(wireCategories.slice(100).map(row => row.id));
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([2, 1, 3]);
});

it.each(['unreadable', 'overlap', 'contradictory count'])(
  'rejects an ambiguous directory collection (%s)', async mode => {
    const rows = wireCategories.slice(0, 100);
    const { result } = await call('swsd_list_categories',
      { query: 'category' }, url => {
        if (mode === 'unreadable') return json([...rows, { id: 'invalid', name: 'Example category' }]);
        if (mode === 'overlap' && pageNumber(url) === 2) return json(wireCategories.slice(99));
        return json(rows, mode === 'contradictory count' ? { 'x-total-count': '153' } : undefined);
      });
    expect(result.isError).toBe(true);
  },
);

it('finds both ends of the 2,744-group directory and paginates the exact substring matches', async () => {
  const groups = Array.from({ length: 2_744 }, (_, i) => ({
    id: i + 1, is_user: i < 2_205,
    name: i === 0 || i === 2_743 ? `Example overlap ${i + 1}` : `Example group ${i + 1}`,
  }));
  const { data, requests } = await call('swsd_list_groups', { query: 'e overlap', page: 2, per_page: 1 }, url => {
    const start = (pageNumber(url) - 1) * 100;
    return json(groups.slice(start, start + 100), capturedPaging(url, groups.length, '/setup/groups.json'));
  });
  expect(data?.groups).toEqual([expect.objectContaining({ id: 2744 })]);
  expect(data?.pagination).toMatchObject({ total: 2, has_more: false });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual(Array.from({ length: 28 }, (_, i) => i + 1));
  expect(requests.every(({ url }) => !url.searchParams.has('query') && !url.searchParams.has('name'))).toBe(true);
});

it.each(['sites', 'departments'])('preserves the verified native name filter and shared pagination for %s', async resource => {
  const { data, requests } = await call('swsd_list_' + resource, { query: 'Example', page: 2, per_page: 1 }, url =>
    json([{ id: 2, name: 'Example' }], capturedPaging(url, 2)));
  expect(data?.[resource]).toEqual([expect.objectContaining({ id: 2, name: 'Example' })]);
  expect(data?.pagination).toMatchObject({ total: 2, has_more: false });
  expect(requests.map(decoded)).toEqual([getPage('/' + resource + '.json', 2, 1, { name: 'Example' })]);
});

it('filters unverified task state labels locally after validating the personal group', async () => {
  const { data, requests } = await call('swsd_list_tasks', { assignee_email: liveEmail, states: ['Completed'] }, url =>
    liveParty(url) ?? json([
      { id: 1, name: 'Example task', state: 'Assigned', assignee: livePersonalGroup },
      { id: 2, name: 'Example task', state: 'Completed', assignee: livePersonalGroup },
    ], capturedPaging(url, 2)));
  expect(data?.tasks).toEqual([expect.objectContaining({ id: 2 })]);
  expect(data?.pagination).toMatchObject({ total: 2, total_scope: 'upstream', matched_total: 1 });
  expect(requests.at(-1)?.url.searchParams.has('state[]')).toBe(false);
});

it.each([
  { total: 10_000, size: 100, advertised: false, requestsExpected: 101 },
  { total: 10_001, size: 100, advertised: false, requestsExpected: 101 },
  { total: 10_001, size: 100, advertised: true, requestsExpected: 1 },
  { total: 1_000, size: 5, advertised: 'pages', requestsExpected: 101 },
])('distinguishes complete, row-limited and request-limited directory scans (%j)', async options => {
  const { total, size, advertised, requestsExpected } = options;
  const { result, data, requests } = await call('swsd_list_roles', { query: 'example', per_page: 1 }, url => {
    const offset = (pageNumber(url) - 1) * size;
    const rows = Array.from({ length: Math.max(0, Math.min(size, total - offset)) },
      (_, i) => ({ id: offset + i + 1, name: 'Example role' }));
    return json(rows, advertised === 'pages' ? { 'x-total-pages': String(total / size) }
      : advertised ? { 'x-total-count': String(total) } : undefined);
  });
  expect(requests).toHaveLength(requestsExpected);
  if (total === 10_000) expect(data?.pagination).toMatchObject({ total, has_more: true });
  else expect(result.content).toEqual([expect.objectContaining({
    text: expect.stringContaining(total > 10_000 ? '10,000-row limit' : '101-request limit'),
  })]);
});

const problemCandidates = Array.from({ length: 150 }, (_, i) => ({
  id: i + 1, name: i === 149 ? 'Example late match' : `Example problem ${i + 1}`,
  state: i < 135 ? 'Closed' : i < 144 ? 'Open' : i < 146 ? 'On_Hold' : 'Known_Issue',
  priority: i < 149 ? 'Low' : 'High',
}));

it('follows short count-only problem pages through an empty terminal probe', async () => {
  const pages = [[1], [2], [3, 4], []];
  const wire: Responder = url => json(pages[pageNumber(url) - 1]?.map(id => ({ id, state: 'Open', name: 'Example' })), {
    'x-total-count': '4', 'x-per-page': '3',
  });
  const visited: number[] = [];
  const ids: number[] = [];
  let next: number | undefined = 1;
  for (let calls = 0; next !== undefined && calls < pages.length; calls++) {
    const page = next;
    const { data, requests } = await call('swsd_list_problems', { page, per_page: 3, state: ['Open'] }, wire);
    visited.push(...requests.map(({ url }) => pageNumber(url)));
    const pagination = data?.pagination as { has_more: boolean; next_page?: number };
    expect(pagination).toMatchObject({ total: 4, matched_total: null, has_more: page < 4 });
    ids.push(...(data?.problems as Array<{ id: number }>).map(row => row.id));
    next = pagination.next_page;
  }
  expect(visited).toEqual([1, 2, 3, 4]);
  expect(ids).toEqual([1, 2, 3, 4]);
});

it('replays the captured 12/3 split of non-Closed problems across two result pages', async () => {
  const rows = [
    ...problemCandidates.slice(0, 88), ...problemCandidates.slice(135, 147),
    ...problemCandidates.slice(88, 135), ...problemCandidates.slice(147),
  ];
  const wire: Responder = url => {
    expect([...url.searchParams.keys()]).toEqual(expect.arrayContaining(['page', 'per_page']));
    expect([...url.searchParams.keys()]).toHaveLength(2);
    const start = (pageNumber(url) - 1) * 100;
    return json(rows.slice(start, start + 100), capturedPaging(url, rows.length));
  };
  const args = { state_is_not: ['Closed'], per_page: 100 };
  const first = await call('swsd_list_problems', args, wire);
  expect(first.data?.problems).toHaveLength(12);
  expect(first.data?.pagination).toMatchObject({ total: 150, matched_total: null, has_more: true, next_page: 2 });
  const second = await call('swsd_list_problems', { ...args, page: (first.data?.pagination as { next_page: number }).next_page }, wire);
  expect(second.data?.problems).toHaveLength(3);
  expect(second.data?.pagination).toMatchObject({ total: 150, matched_total: null, has_more: false });
  const ids = [first.data?.problems, second.data?.problems].flat().map(row => (row as { id: number }).id);
  expect(ids).toEqual(problemCandidates.slice(135).map(row => row.id));
});
const wireProblems: Responder = url => {
  if (['state', 'state[]', 'state_is_not', 'state_is_not[]'].some(key => url.searchParams.has(key))) {
    return json([], capturedPaging(url, 0));
  }
  const start = (pageNumber(url) - 1) * 100;
  return json(problemCandidates.slice(start, start + 100).map((row, i) => i % 2 ? { problem: row } : row),
    capturedPaging(url, 150));
};

it.each([
  { state: ['Open'], expected: 9 },
  { state_is_not: ['Closed'], expected: 15 },
  { state: [' OPEN ', 'on hold', 'Known_Issue'], state_is_not: ['known issue'], expected: 11 },
  { state: ['on  HOLD'], expected: 2 },
  { query: 'late', priority: ['high'], expected: 1 },
])('checks the candidate pages when the problem API gives false zeroes for state filters (%j)', async scenario => {
  const { expected, ...filters } = scenario;
  const first = await call('swsd_list_problems', { ...filters, per_page: 100 }, wireProblems);
  expect(first.data?.problems).toEqual([]);
  expect(first.data?.pagination).toMatchObject({ total: 150, total_scope: 'upstream', matched_total: null, next_page: 2 });
  expect(first.result.content).toEqual([expect.objectContaining({ text: expect.stringMatching(/Examined 100 candidates.*More candidate pages remain/) })]);
  const last = await call('swsd_list_problems', { ...filters, page: 2, per_page: 100 }, wireProblems);
  expect(last.data?.problems).toHaveLength(expected);
  expect(last.data?.pagination).toMatchObject({ total: 150, total_scope: 'upstream', matched_total: null, has_more: false });
  expect([...first.requests, ...last.requests].every(({ url }) => [...url.searchParams.keys()].every(
    key => key === 'page' || key === 'per_page',
  ))).toBe(true);
  if (expected === 2) expect(last.data?.problems).toEqual(Array(2).fill(expect.objectContaining({ state: 'On_Hold' })));
});

it('hydrates a malformed problem state by ID and keeps absent candidate totals unknown', async () => {
  const args = { state: ['Open'] };
  const hydrated = await call('swsd_list_problems', args, url => url.pathname === '/problems.json'
    ? json([{ id: '96', name: 'Example problem', state: 7 }], { 'x-total-count': '1' })
    : json({ problem: { id: '96', state: 'Open' } }));
  expect(hydrated.data?.pagination).toMatchObject({ matched_total: 1 });
  expect(hydrated.data?.problems).toEqual([expect.objectContaining({ state: 'Open' })]);
  expect(hydrated.requests[1]?.url).toMatchObject({ pathname: '/problems/96.json', search: '' });
  const unreadable = await call('swsd_list_problems', args, url => url.pathname === '/problems.json'
    ? json([{ id: 96, name: 'Example problem' }]) : json({ problem: { id: 97, state: 'Open' } }));
  expect(unreadable.result.isError).toBe(true);
  const missingCount = await call('swsd_list_problems', args, () => json([{ id: 96, state: 'Open' }]));
  expect(missingCount.data?.pagination).toMatchObject({ total_scope: 'unknown', matched_total: null, next_page: 2 });
});

it('applies solution category and full visible text without relying on native query combinations', async () => {
  const { data, requests } = await call('swsd_search_solutions', { query: 'late term', category: 'Example' }, () => json([
    { id: 1, name: 'Example solution', category: { name: 'Other' }, description_no_html: 'Late term' },
    { solution: { id: 2, name: 'Example solution', category: { name: 'Example' }, description_no_html: 'x'.repeat(250) + ' late term' } },
  ], { 'x-total-count': '2' }));
  expect(data?.solutions).toEqual([expect.objectContaining({ id: 2 })]);
  expect(data?.pagination).toMatchObject({ total: 1, has_more: false });
  expect(requests[0]?.url.search).toBe('?page=1&per_page=25');
});

it('keeps layout on a verified solution detail read without adding collection pagination', async () => {
  const { data, requests } = await call('swsd_search_solutions', { query: 'example detail', category: 'Example' }, url =>
    url.pathname === '/solutions.json'
      ? json([{ id: 1, name: 'Example solution' }], capturedPaging(url, 1))
      : json({ solution: { id: 1, category: { name: 'Example' }, description: '<p>Example detail</p>' } }));
  expect(data?.solutions).toEqual([expect.objectContaining({ id: 1 })]);
  expect(requests[1]?.url).toMatchObject({ pathname: '/solutions/1.json', search: '?layout=long' });
});

it('advances through headerless custom field pages that ignore the size-one probe', async () => {
  const fields = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, name: 'Example field', active: true }));
  const { data, requests } = await call('swsd_describe_custom_fields', {}, url => {
    const size = url.searchParams.get('per_page') === '1' ? 2 : 4;
    const start = (pageNumber(url) - 1) * size;
    return json(fields.slice(start, start + size));
  });
  expect(data?.pagination).toMatchObject({ total: 6 });
  expect(requests.map(({ url }) => [pageNumber(url), url.searchParams.get('per_page')])).toEqual([
    [1, '1'], [2, '1'], [1, '100'], [2, '100'], [3, '100'],
  ]);
});

const statsWindow = { from: '2026-11-01', to: '2026-11-06' };
const createdTickets = Array.from({ length: 191 }, (_, i) => ({
  ...liveIncident, id: i + 1, due_at: undefined, updated_at: i < 120 ? liveIncident.updated_at : '2026-11-07T00:00:00Z',
}));
const updatedTickets = [
  ...createdTickets.slice(0, 120),
  ...Array.from({ length: 407 }, (_, i) => ({ ...liveIncident, id: 192 + i, due_at: undefined, created_at: '2026-10-01T00:00:00Z' })),
];

const wireStats: Responder = url => {
  const rows = url.searchParams.has('created_from') ? createdTickets : updatedTickets;
  const size = Number(url.searchParams.get('per_page'));
  const offset = (pageNumber(url) - 1) * size;
  return json(rows.slice(offset, offset + size), capturedPaging(url, rows.length));
};

it('replays the 191/527 date streams and counts the 598-ticket union at the default budget', async () => {
  const { result, data, requests } = await callCoverage(statsWindow, wireStats);
  expect(result.isError).not.toBe(true);
  expect(requests).toHaveLength(8);
  expect(requests.map(({ url }) => [url.searchParams.has('created_from'), pageNumber(url)])).toEqual([
    [true, 1], [false, 1], [true, 2], [false, 2], [false, 3], [false, 4], [false, 5], [false, 6],
  ]);
  expect(data?.totals).toMatchObject({ total: 598, created_in_window: 191, resolved_in_window: null, breached: null });
  expect(data?.scanned).toMatchObject({ counts: { total: 598 }, missing_resolved_at: 598, resolution_duration_samples: 0 });
  expect(data?.scan).toMatchObject({ truncated: false,
    created: { rows_scanned: 191, upstream_candidates: 191, pages_scanned: 2, complete: true },
    updated: { rows_scanned: 527, upstream_candidates: 527, pages_scanned: 6, complete: true },
  });
});

it('L5 returns the legacy totals after the complete 191/527 scan with sparse resolution and SLA fields', async () => {
  const wire: Responder = url => {
    const rows = url.searchParams.has('created_from') ? createdTickets : updatedTickets;
    const offset = (pageNumber(url) - 1) * 100;
    return json(rows.slice(offset, offset + 100).map(row => ({
      ...row, due_at: row.id === 3 ? undefined : null,
      sla_violations: row.id === 1 ? [{ name: 'Response', violation_type: 'response' }] : [],
      ...(row.id === 2 ? { state: 'Resolved', resolved_at: '2026-11-04T00:00:00Z' } : {}),
    })), capturedPaging(url, rows.length));
  };
  const { result, data, followUp, requests } = await call('swsd_ticket_stats', statsWindow, wire, undefined, undefined,
    { ...statsWindow, result_format: 'coverage' });
  expect(requests).toHaveLength(16);
  expect(data).toMatchObject({
    totals: { total: 598, open: 597, created_in_window: 191, breached: 1, resolved_in_window: 1, unassigned: 0 },
    median_resolution_hours: 24, scan: { truncated: false, pages_scanned: 8 },
  });
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringMatching(/breach count is a lower bound.*recorded resolution timestamps/) })]);
  expect(followUp?.structuredContent).toMatchObject({ totals: { total: 598, breached: null, resolved_in_window: null },
    scan: { truncated: false, inconsistent_membership: false,
      created: { complete: true, stop_reason: 'exhausted', rows_scanned: 191, unreadable_timestamps: 0 },
      updated: { complete: true, stop_reason: 'exhausted', rows_scanned: 527, unreadable_timestamps: 0 } } });
});

it('L5 keeps verified ticket totals when a complete scan lacks some state or assignment evidence', async () => {
  const row = { ...liveIncident, assignee: undefined, state: undefined, due_at: null, sla_violations: [] };
  const { data, result, followUp } = await call('swsd_ticket_stats', statsWindow, url => json([row], capturedPaging(url, 1)),
    undefined, undefined, { ...statsWindow, result_format: 'coverage' });
  expect(data).toMatchObject({ totals: { total: 1, open: 0, unassigned: 0 }, scan: { truncated: false } });
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringMatching(/open count is a lower bound.*unassigned count is a lower bound/) })]);
  expect(followUp?.structuredContent).toMatchObject({ totals: { total: 1, open: null, unassigned: null } });
});

it.each([{ group: 'Example team' }, { assigned_to_group: queue }])('L4/L5 returns zero legacy stats for an empty team (%j)', async scope => {
  const { data, requests } = await call('swsd_ticket_stats', { ...statsWindow, ...scope }, url =>
    url.pathname === '/groups.json' ? json(pageNumber(url) === 1 ? [liveTeam] : []) : json([], capturedPaging(url, 0)));
  expect(data).toMatchObject({ totals: { total: 0, open: 0, created_in_window: 0, breached: 0, resolved_in_window: 0, unassigned: 0 },
    scan: { truncated: false, pages_scanned: 2 }, median_resolution_hours: null });
  expect(requests.filter(({ url }) => url.pathname === '/incidents.json').map(({ url }) => url.searchParams.get('assigned_to_group[]')))
    .toEqual([String(queue), String(queue)]);
});

it.each([
  ['swsd_list_incidents', { assigned_to_group: queue }, 'incidents'],
  ['swsd_list_my_incidents', { assigned_to_group: queue }, 'incidents'],
  ['swsd_my_queue', { assigned_to_group: queue }, 'incidents'],
  ['swsd_sla_risk', { assigned_to_group: queue }, 'incidents'],
  ['swsd_list_problems', { state: ['Open'] }, 'problems'],
  ['swsd_list_catalog_items', {}, 'items'],
  ['swsd_search_solutions', {}, 'solutions'],
  ['swsd_list_tasks', { assignee_email: liveEmail }, 'tasks'],
  ['swsd_list_users', { query: 'missing' }, 'users'],
  ['swsd_list_groups', {}, 'groups'],
  ['swsd_list_roles', {}, 'roles'],
  ['swsd_list_categories', {}, 'categories'],
  ['swsd_list_sites', {}, 'sites'],
  ['swsd_list_departments', {}, 'departments'],
  ['swsd_list_hardware_assets', {}, 'hardware_assets'],
  ['swsd_list_mobile_devices', {}, 'mobile_devices'],
  ['swsd_list_printers', {}, 'printers'],
  ['swsd_list_software_assets', {}, 'software_assets'],
  ['swsd_list_other_assets', {}, 'other_assets'],
  ['swsd_list_configuration_items', {}, 'configuration_items'],
  ['swsd_list_contracts', {}, 'contracts'],
  ['swsd_list_change_catalogs', {}, 'change_catalogs'],
  ['swsd_list_purchase_orders', {}, 'purchase_orders'],
  ['swsd_list_risks', {}, 'risks'],
  ['swsd_list_vendors', {}, 'vendors'],
  ['swsd_list_changes', {}, 'changes'],
  ['swsd_list_releases', {}, 'releases'],
  ['swsd_describe_custom_fields', {}, 'custom_fields'],
] as const)('L4 accepts the canonical empty collection in %s', async (name, args, key) => {
  const { data, result } = await call(name, args, url =>
    (url.pathname !== '/users.json' || name !== 'swsd_list_users' ? liveParty(url) : undefined) ?? json([], capturedPaging(url, 0)));
  expect(result.isError).toBeUndefined();
  expect(data?.[key]).toEqual([]);
  expect(data?.pagination).toMatchObject({ page: 1, total: 0, has_more: false });
});

it('keeps the observed 75 separate from exact totals at the captured 25-by-5 budget', async () => {
  const { data } = await callCoverage({ ...statsWindow, max_pages: 5, per_page: 25 }, wireStats);
  expect(data?.totals).toMatchObject({ total: null, created_in_window: null });
  expect(data?.scanned).toMatchObject({ counts: { total: 75, created_in_window: 75 } });
  expect(data?.scan).toMatchObject({ truncated: true,
    created: { upstream_candidates: 191, pages_scanned: 3, stop_reason: 'budget' },
    updated: { upstream_candidates: 527, pages_scanned: 2, stop_reason: 'budget' },
  });
});

it('can complete the created count independently and refuses drifting stream counts', async () => {
  const limited = await callCoverage({ ...statsWindow, max_pages: 4 }, wireStats);
  expect(limited.data?.totals).toMatchObject({ total: null, created_in_window: 191 });
  const drifted = await callCoverage(statsWindow, url => {
    if (!url.searchParams.has('created_from') || pageNumber(url) !== 2) return wireStats(url);
    return json(createdTickets.slice(100), capturedPaging(url, 193));
  });
  expect(drifted.data?.totals).toMatchObject({ total: null, created_in_window: null });
  expect(drifted.data?.scan).toMatchObject({ created: { upstream_candidates: null, stop_reason: 'inconsistent' } });
});

it('checks headerless stats exhaustion before counting and excludes the upper boundary', async () => {
  const { data, requests } = await callCoverage(statsWindow, url => json(pageNumber(url) === 2 ? [] : [
    liveIncident, { ...liveIncident, id: id + 1, created_at: '2026-11-06T00:00:00Z', updated_at: '2026-11-06T00:00:00Z' },
  ]));
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([1, 1, 2, 2]);
  expect(data?.totals).toMatchObject({ total: 1, created_in_window: 1 });
  expect(data?.scan).toMatchObject({ truncated: false, created: { upstream_candidates: null }, updated: { upstream_candidates: null } });
});

it('sends the same queue ID for a resolved team name and numeric scope, including a zero-ticket team', async () => {
  const respond: Responder = url => url.pathname === '/groups.json' ? json([liveTeam], capturedPaging(url, 1))
    : url.searchParams.has('assigned_to_group[]') ? json([], capturedPaging(url, 0)) : wireStats(url);
  const named = await callCoverage({ ...statsWindow, group: ' example TEAM ' }, respond);
  const numeric = await callCoverage({ ...statsWindow, assigned_to_group: queue }, respond);
  expect(named.data?.scope).toEqual({ assigned_to_group: queue, group: 'Example team' });
  expect(numeric.data?.scope).toEqual({ assigned_to_group: queue });
  expect(named.data?.totals).toMatchObject({ total: 0, created_in_window: 0 });
  expect(named.requests.slice(1).map(({ url }) => url.href)).toEqual(numeric.requests.map(({ url }) => url.href));
  expect(numeric.requests.every(({ url }) => url.searchParams.get('assigned_to_group[]') === String(queue))).toBe(true);
  const ignored = await callCoverage({ ...statsWindow, assigned_to_group: queue + 1 }, wireStats);
  expect(ignored.result.isError).toBe(true);
  expect(ignored.requests).toHaveLength(1);
});

it.each([
  { args: { group: 'Unknown' }, directory: [liveTeam] },
  { args: { group: 'Example team' }, directory: [liveTeam, { ...liveTeam, id: 32 }] },
  { args: { group: 'Example team' }, directory: [{ id: queue, name: 'Example team' }] },
  { args: { group: 'Example team' }, directory: [liveTeam], incomplete: true },
  { args: { group: 'Example team', assigned_to_group: queue }, directory: [liveTeam] },
  { args: { gruop: 'Example team' }, directory: [liveTeam] },
])('rejects unverifiable stats scopes before fetching incidents (%j)', async scenario => {
  const { result, requests } = await callCoverage({ ...statsWindow, ...scenario.args }, url =>
    json(scenario.directory, capturedPaging(url, scenario.incomplete ? 200 : scenario.directory.length)));
  expect(result.isError).toBe(true);
  expect(requests.every(({ url }) => url.pathname === '/groups.json')).toBe(true);
});

it.each([
  'swsd_list_incidents', 'swsd_list_my_incidents', 'swsd_my_queue', 'swsd_sla_risk',
  'swsd_list_changes', 'swsd_list_releases', 'swsd_list_purchase_orders', 'swsd_list_hardware_assets', 'swsd_change_calendar',
])('rejects unsupported scope at MCP registration for %s', async name => {
  const scope = name.startsWith('swsd_list_') && !name.includes('incidents') ? { state: ['Closed'] } : { group: 'Example team' };
  const { result, requests } = await call(name, scope, () => json([]));
  expect(result.isError).toBe(true);
  expect(requests).toEqual([]);
});

it.each(['swsd_list_incidents', 'swsd_sla_risk', 'swsd_list_hardware_assets', 'swsd_ticket_stats'])(
  '%s accepts an unrelated published input extension without sending it to SWSD', async tool => {
    const { result, requests } = await call(tool, { client_reference: 'triage-card' }, url => json([], capturedPaging(url, 0)));
    expect(result.isError).toBeUndefined();
    expect(requests).toHaveLength(tool === 'swsd_ticket_stats' ? 2 : 1);
    expect(requests.every(({ url }) => !url.searchParams.has('client_reference'))).toBe(true);
  },
);

it.each([
  ['swsd_list_incidents', true], ['swsd_list_my_incidents', false], ['swsd_my_queue', true],
  ['swsd_sla_risk', true], ['swsd_ticket_stats', false], ['swsd_list_tasks', true],
  ['swsd_list_problems', true], ['swsd_list_catalog_items', false], ['swsd_search_solutions', false],
  ['swsd_change_calendar', true], ['swsd_list_changes', false], ['swsd_list_releases', false],
  ['swsd_list_hardware_assets', false], ['swsd_list_mobile_devices', false], ['swsd_list_printers', false],
  ['swsd_list_software_assets', false], ['swsd_list_other_assets', false], ['swsd_list_configuration_items', false],
  ['swsd_list_contracts', false], ['swsd_list_purchase_orders', false], ['swsd_list_vendors', false],
  ['swsd_list_change_catalogs', false], ['swsd_list_risks', false],
] as const)('%s rejects assignment IDs and aliases before any SWSD GET', async (tool, acceptsEmail) => {
  const required = tool === 'swsd_list_tasks' ? { assignee_email: email } : {};
  const { result, concurrent, followUp, requests } = await call(tool, { ...required, assignee_id: personalGroup },
    () => json([liveIncident]), undefined,
    { ...required, 'assignee_id[]': [personalGroup] }, { ...required, 'Assignee-Id[]': [personalGroup] });
  for (const response of [result, concurrent, followUp]) {
    expect(response).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('does not support the assignee_id filter') }] });
    if (acceptsEmail) expect(response).toMatchObject({ content: [{ text: expect.stringContaining('assignee_email') }] });
  }
  expect(requests).toEqual([]);
});

it.each(['swsd_list_incidents', 'swsd_sla_risk', 'swsd_ticket_stats'])(
  '%s rejects a misspelled assignment filter before broadening the read', async tool => {
    const { result, requests } = await call(tool, { assigned_to_grop: queue }, () => json([]));
    expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('Use assigned_to_group') }] });
    expect(requests).toEqual([]);
  },
);

it.each(['swsd_list_incidents', 'swsd_sla_risk'])('%s validates the primary wire ID before projecting the row', async tool => {
  const malformed = await call(tool, {}, url => json([{ ...incident, id: '1e2' }], capturedPaging(url, 1)));
  expect(malformed.data).toMatchObject({ incidents: [], pagination: { matched_total: null } });
  expect(malformed.result._meta?.['swsd/incomplete'] ?? (malformed.data?.scan as { incomplete?: boolean })?.incomplete).toBe(true);
  const decimalId = await call(tool, {}, url => json([{ ...incident, id: '100' }], capturedPaging(url, 1)));
  expect(decimalId.data).toMatchObject({ incidents: [{ id: 100 }], pagination: { matched_total: 1 } });
});

it('exposes a duplicate on a terminal queue page and counts SLA display rows separately from matches', async () => {
  const queueResult = await call('swsd_my_queue', { assigned_to_group: queue }, url => json([incident, incident], capturedPaging(url, 2)));
  expect(queueResult.result._meta).toMatchObject({ 'swsd/incomplete': true });
  expect(queueResult.data?.scan).toMatchObject({ matches_in_page: 1, unscanned_candidates_remain: false });
  const risk = await call('swsd_sla_risk', { max_results: 1, include_no_due_date: true }, url =>
    json([incident, { ...incident, id: id + 1 }], capturedPaging(url, 2)));
  expect(risk.data?.incidents).toHaveLength(1);
  expect(Object.values(risk.data?.counts ?? {})).toEqual([1]);
  expect(risk.data?.scan).toMatchObject({ matches_scanned: 2, matches_in_page: 1, display_cap_applied: true, truncated: true });
});

const decoded = ({ url, method, body }: Awaited<ReturnType<typeof call>>['requests'][number]) => [
  method, url.pathname, Object.fromEntries([...new Set(url.searchParams.keys())].map(key => {
    const values = url.searchParams.getAll(key);
    return [key, values.length === 1 ? values[0] : values];
  })), ...(body ? [JSON.parse(String(body))] : []),
];
const getPage = (path: string, page: number, per_page: number, params = {}) =>
  ['GET', path, { ...params, page: String(page), per_page: String(per_page) }];
const pageNumber = (url: URL) => Number(url.searchParams.get('page'));
const threePages = { 'X-Total-Pages': '3', 'X-Per-Page': '1' };

it('round 2 N1 verifies every display-number candidate before writing', async () => {
  const { result, requests } = await call('swsd_link_records_to_incident', { incident_id: incident.number, change_numbers: [8] }, (url, init) => {
    if (url.pathname !== '/incidents.json') return json({ ...incident, changes: init?.method === 'PUT' ? [{ number: 8 }] : [] });
    const page = pageNumber(url);
    return json([{ ...incident, id: id + page - 1, number: page === 2 ? 305 : incident.number }], page === 1 ? threePages : {});
  });
  expect(requests.map(decoded)).toEqual([1, 2, 3].map(page => getPage('/incidents.json', page, 25, { query: String(incident.number) })));
  expect(result.isError).toBe(true);
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringMatching(/multiple.*match/i) })]);
});

it.each([false, true])('round 2 N2 verifies an already linked problem after adding a change (readback recovers=%s)', async recover => {
  let written = false;
  const { result, requests } = await call('swsd_link_records_to_incident', { incident_id: id, change_numbers: [8], problem_number: 9 }, (_url, init) => {
    if (init?.method === 'PUT') written = true;
    return json({ ...incident, problems: !written || (recover && init?.method === 'GET') ? [{ number: 9 }] : [],
      changes: written ? [{ number: 8 }] : [] });
  });
  expect(requests.map(decoded)).toEqual([
    getPage(path, 1, 25, { layout: 'long' }), getPage(path, 1, 25, { layout: 'long' }),
    ['PUT', path, {}, { incident: { changes: [{ number: 8 }] } }], getPage(path, 1, 25, { layout: 'long' }),
  ]);
  expect(Boolean(result.isError)).toBe(!recover);
});

it.each(['cc', 'cc_remove'])('round 2 N2 verifies a no-op %s request when editing the title', async field => {
  let written = false;
  const before = field === 'cc' ? [email] : [];
  const { result, requests } = await call('swsd_update_incident', { id, name: 'Edited', [field]: [email] }, (_url, init) => {
    if (init?.method === 'PUT') written = true;
    return json({ ...incident, cc: written ? field === 'cc' ? [] : [email] : before });
  });
  expect(requests.filter(request => request.method === 'PUT').map(decoded)).toEqual([['PUT', path, {}, { incident: { name: 'Edited' } }]]);
  expect(requests.at(-1)).toMatchObject({ method: 'GET' });
  expect(result.isError).toBe(true);
});

it.each([false, 'false', true])('round 2 N3 and finding 9 verify personal assignment on readback (%s)', async marker => {
  const { result, requests } = await call('swsd_assign_incident', { id, assignee_email: email }, (_url, init) =>
    json({ ...incident, assignee: { email, is_user: init?.method === 'PUT' ? false : marker } }));
  expect(requests.map(decoded)).toEqual([
    ['PUT', path, {}, { incident: { assignee: { email } } }], getPage(path, 1, 25, { layout: 'long' }),
  ]);
  expect(Boolean(result.isError)).toBe(marker !== true);
});

it.each(['same', 'conflicting'])('round 2 N4 and finding 5 reject duplicate user IDs (%s)', async kind => {
  const other = { id: 54, email: 'someone@example.test', group_ids: [82] };
  const { result, requests } = await call('swsd_list_tasks', { assignee_email: email }, url => url.pathname === '/users.json'
    ? json([other, kind === 'same' ? other : { ...other, id: '54', email }], { 'X-Total-Count': '2' }) : party(url) ?? json([]));
  expect(requests.map(decoded)).toEqual([getPage('/users.json', 1, 100, { email })]);
  expect(result.isError).toBe(true);
});

it('round 2 finding 5 rejects overlapping requester pages even with a matching email and no count', async () => {
  const matching = { id: 52, email };
  const { result, requests } = await call('swsd_list_incidents', { requester_email: email }, url => {
    if (url.pathname !== '/requesters.json') return json([incident]);
    return pageNumber(url) === 1 ? json([matching], { 'X-Total-Pages': '2' }) : json([matching, { ...matching, id: 53 }]);
  });
  expect(requests.map(decoded)).toEqual([1, 2].map(page => getPage('/requesters.json', page, 100, { email })));
  expect(result.isError).toBe(true);
});

it.each([3, 4])('round 2 N5 carries the advertised bound in each stats stream with budget %s', async max_pages => {
  const from = '2026-11-01T00:00:00.000Z';
  const to = '2026-11-06T00:00:00.000Z';
  const { data, requests } = await callCoverage({ from, to, max_pages }, url => {
    const page = pageNumber(url);
    return url.searchParams.has('created_from')
      ? json([{ ...incident, id: id + page, updated_at: '2026-11-07T00:00:00Z' }], page === 1 ? threePages : {}) : json([]);
  });
  expect(requests.map(decoded)).toEqual([
    getPage('/incidents.json', 1, 100, { created_from: from, created_to: to }),
    getPage('/incidents.json', 1, 100, { updated_from: from, updated_to: to }),
    ...[2, 3].slice(0, max_pages - 2).map(page => getPage('/incidents.json', page, 100, { created_from: from, created_to: to })),
  ]);
  expect(data?.scan).toMatchObject({ pages_scanned: max_pages, truncated: max_pages === 3 });
  expect(data?.totals).toMatchObject({ created_in_window: max_pages === 3 ? null : 3 });
});

it('round 2 N5 keeps the newest projection of a repeated ticket and marks the stream incomplete', async () => {
  const { data, requests } = await callCoverage({ from: '2026-11-01', to: '2026-11-06' }, url => {
    if (url.searchParams.has('updated_to')) return json([]);
    return json([pageNumber(url) === 1 ? incident : { ...incident, state: 'Closed', updated_at: '2026-11-05T00:00:00Z' }], fullPageHeaders);
  });
  expect(requests.map(({ url }) => [url.searchParams.has('created_to'), pageNumber(url)])).toEqual([[true, 1], [false, 1], [true, 2]]);
  expect(data?.scan).toMatchObject({ pages_scanned: 3, truncated: true, created: { stop_reason: 'inconsistent' } });
  expect(data?.scanned).toMatchObject({ counts: { total: 1, open: 0 } });
  expect(data?.totals).toMatchObject({ total: null });
});

it.each([2, 3])('round 2 N5 retains calendar bounds with budget %s', async max_pages => {
  const { data, requests } = await call('swsd_change_calendar', { kinds: ['change'], max_pages, per_page: 25 }, url => {
    const page = pageNumber(url);
    return json([{ change: { id: page, name: 'Change' } }], page === 1 ? threePages : {});
  });
  expect(requests.map(decoded)).toEqual([1, 2, 3].slice(0, max_pages).map(page => getPage('/changes.json', page, 25)));
  expect(data?.scan).toMatchObject({ truncated: max_pages === 2, unscheduled: max_pages });
});

it.each(['warranty', 'comment', 'attachment'])('round 2 N5 and audit retain the third %s page', async kind => {
  const warranty = kind === 'warranty';
  const attachment = kind === 'attachment';
  const collection = warranty ? `/hardwares/${id}/warranties.json` : `/incidents/${id}/comments.json`;
  const tool = warranty ? 'swsd_delete_hardware_warranty' : attachment ? 'swsd_get_incident_attachment' : 'swsd_delete_comment';
  const args = warranty ? { hardware_id: id, warranty_id: 3 } : attachment ? { id } : { incident_id: id, comment_id: 3 };
  const { data, requests, result } = await call(tool, args, url => {
    if (url.pathname === path) return json(incident);
    const page = pageNumber(url);
    const headers = page === 1 ? threePages : {};
    return warranty ? json({ warranties: [{ warranty: { id: page, service: 'Cover' } }] }, headers)
      : json([{ id: page, body: 'Comment' }], headers);
  });
  expect(requests.map(decoded)).toEqual([
    ...(attachment ? [getPage(path, 1, 25, { layout: 'long' })] : []),
    ...[1, 2, 3].map(page => getPage(collection, page, warranty ? 25 : 100)),
  ]);
  expect(result.isError).not.toBe(true);
  if (!attachment) expect(data?.would_delete).toMatchObject({ id: 3 });
});

it('round 2 finding 18 rejects an exact warranty-list count with a repeated ID', async () => {
  const { result, requests } = await call('swsd_list_hardware_warranties', { hardware_id: id }, () =>
    json({ warranties: [{ id: 1 }, { id: 1 }] }, { 'X-Total-Count': '2' }));
  expect(requests.map(decoded)).toEqual([getPage(`/hardwares/${id}/warranties.json`, 1, 25)]);
  expect(result.isError).toBe(true);
});

it.each([undefined, 'dry-run'] as const)('round 2 N6 preflights solution-link overflow in %s mode', async mode => {
  const solutions = Array.from({ length: 1_000 }, (_, index) => ({ id: 190000000 + index }));
  let written = false;
  const { result, requests } = await call('swsd_link_solution_to_incident', { incident_id: id, solution_id: 190001000 }, (_url, init) => {
    if (init?.method === 'PUT') written = true;
    return json({ ...incident, solutions: written ? [...solutions, { id: 190001000 }] : solutions });
  }, mode);
  expect(requests.map(decoded)).toEqual([getPage(path, 1, 25, { layout: 'long' })]);
  expect(result.isError).toBe(true);
});

it.each([false, true])('round 2 N7 and finding 17 reconcile the restarted custom-field walk with the size-one probe (size header=%s)', async sizeHeader => {
  const fields = Array.from({ length: 3 }, (_, index) => ({ id: index + 1, name: 'Field ' + (index + 1), type: 'Text', active: true }));
  const { result, requests } = await call('swsd_describe_custom_fields', {}, url => url.searchParams.get('per_page') === '1'
    ? json(fields.slice(0, 1), { 'X-Total-Pages': '27', ...(sizeHeader ? { 'X-Per-Page': '1' } : {}) }) : json(pageNumber(url) === 1 ? fields : []));
  expect(requests.map(decoded)).toEqual([getPage('/custom_fields.json', 1, 1), getPage('/custom_fields.json', 1, 100), getPage('/custom_fields.json', 2, 100)]);
  expect(result.isError).toBe(true);
});

it.each([{ total: 1, sizeHeader: true }, { total: 27, sizeHeader: false }])(
  'round 3 finding 17 verifies an ambiguous one-field probe ($total fields, size header=$sizeHeader)', async ({ total, sizeHeader }) => {
    const fields = Array.from({ length: total }, (_, index) => ({ id: index + 1, name: `Field ${index + 1}`, active: true }));
    const collection = '/custom_fields.json';
    const { data, requests } = await call('swsd_describe_custom_fields', {}, url => {
      const size = Number(url.searchParams.get('per_page'));
      const start = (pageNumber(url) - 1) * size;
      return json(fields.slice(start, start + size), sizeHeader ? { 'X-Per-Page': String(size) } : undefined);
    });
    expect(requests.map(decoded)).toEqual([getPage(collection, 1, 1),
      ...(!sizeHeader ? [getPage(collection, 2, 1)] : []), getPage(collection, 1, 100), getPage(collection, 2, 100)]);
    expect(data?.pagination).toMatchObject({ total });
  },
);

it.each(['complete', 'next link', 'missing probe ID'])('round 3 finding 17 verifies a 2,000-field directory (%s)', async mode => {
  const collection = '/custom_fields.json';
  const fields = Array.from({ length: 2_000 }, (_, i) => ({ id: i + 1, name: `Field ${i + 1}`, active: true }));
  const { result, data, requests } = await call('swsd_describe_custom_fields', {}, url => {
    if (url.searchParams.get('per_page') === '1') {
      return json([fields[0]], { 'X-Total-Pages': '2000', 'X-Per-Page': '1' });
    }
    const page = pageNumber(url);
    const rows = fields.slice((page - 1) * 100, page * 100);
    if (mode === 'missing probe ID' && page === 1) rows[0] = { id: 2001, name: 'Replacement', active: true };
    return json(rows, mode === 'next link' && page === 20 ? { Link: '<?page=21>; rel="next"' } : undefined);
  });
  expect(requests.map(decoded)).toEqual([getPage(collection, 1, 1), ...Array.from({ length: 20 }, (_, i) => getPage(collection, i + 1, 100))]);
  if (mode === 'complete') expect(data?.pagination).toMatchObject({ total: 2_000 });
  else expect(result.isError).toBe(true);
});

it('round 2 N8 refuses an exact local incident total with duplicate IDs', async () => {
  const { data, requests } = await call('swsd_list_incidents', { origins: ['Portal'] }, () =>
    json([incident, { ...incident, name: 'Conflicting projection' }], { 'X-Total-Count': '2' }));
  expect(requests.map(decoded)).toEqual([getPage('/incidents.json', 1, 25)]);
  expect(data?.incidents).toEqual([expect.objectContaining({ id })]);
  expect(data?.pagination).toMatchObject({ matched_total: null, has_more: true, next_page: 2 });
});

it('round 2 N9 distinguishes incomplete SLA results from a next page', async () => {
  const { data, requests } = await call('swsd_sla_risk', { max_results: 5, include_no_due_date: true }, url =>
    json([incident], pageNumber(url) === 1 ? { 'X-Total-Pages': '2', 'X-Total-Count': '2', 'X-Per-Page': '1' } : {}));
  expect(requests.map(decoded)).toEqual([1, 2].map(page => getPage('/incidents.json', page, 25,
    { 'state_is_not[]': ['Resolved', 'Closed'], sort_by: 'due_at', sort_order: 'ASC' })));
  expect(data?.pagination).toMatchObject({ has_more: false, matched_total: null });
  expect(data?.scan).toMatchObject({ truncated: true, incomplete: true, unscanned_candidates_remain: false });
});

it('round 2 N10 preserves the hardware list summary punctuation', async () => {
  const { result, requests } = await call('swsd_list_hardware_assets', {}, () => json([]));
  expect(requests[0]?.url.pathname).toBe('/hardwares.json');
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringMatching(/\(page 1\)\.$/) })]);
});

const fullPageHeaders = { 'X-Total-Pages': '2', 'X-Total-Count': '2', 'X-Per-Page': '1' };
const twoPageReads = (path: string, size: number, params = {}) => [1, 2].map(page => getPage(path, page, size, params));
const twoPageFixtures = [
  { name: 'swsd_get_incident', args: { id: incident.number },
    wire: [...twoPageReads('/incidents.json', 25, { query: String(incident.number) }), getPage(path, 1, 25)] },
  { name: 'swsd_list_incidents', args: { requester_email: email }, wire: [
    ...twoPageReads('/requesters.json', 100, { email }), getPage('/incidents.json', 1, 25, { 'requested_by[]': '52' }),
  ] },
  { name: 'swsd_list_tasks', args: { assignee_email: email }, wire: [
    ...twoPageReads('/users.json', 100, { email }), ['GET', '/groups/82.json', {}],
    getPage('/tasksv2.json', 1, 25, { 'assigned_to[]': '82', layout: 'long' }),
  ] },
  { name: 'swsd_list_roles', args: { query: 'desk' }, wire: twoPageReads('/roles.json', 100) },
  { name: 'swsd_change_calendar', args: { kinds: ['change'] }, wire: twoPageReads('/changes.json', 100) },
  { name: 'swsd_delete_hardware_warranty', args: { hardware_id: id, warranty_id: 2 }, wire: twoPageReads(`/hardwares/${id}/warranties.json`, 25) },
  { name: 'swsd_delete_comment', args: { incident_id: id, comment_id: 2 }, wire: twoPageReads(`/incidents/${id}/comments.json`, 100) },
  { name: 'swsd_get_incident_attachment', args: { id },
    wire: [getPage(path, 1, 25, { layout: 'long' }), ...twoPageReads(`/incidents/${id}/comments.json`, 100)] },
  { name: 'swsd_describe_custom_fields', args: {}, wire: [getPage('/custom_fields.json', 1, 1), ...twoPageReads('/custom_fields.json', 100)] },
  { name: 'swsd_sla_risk', args: { max_results: 3 }, wire: twoPageReads('/incidents.json', 25,
    { 'state_is_not[]': ['Resolved', 'Closed'], sort_by: 'due_at', sort_order: 'ASC' }) },
  { name: 'swsd_ticket_stats', args: { from: '2026-11-01', to: '2026-11-06', result_format: 'coverage' }, wire: [1, 2].flatMap(page =>
    ['created', 'updated'].map(key => getPage('/incidents.json', page, 100,
      { [key + '_from']: '2026-11-01T00:00:00.000Z', [key + '_to']: '2026-11-06T00:00:00.000Z' }))) },
];

it.each(twoPageFixtures)('legacy wire comparison for well-formed pages in $name', async ({ name, args, wire }) => {
  const { result, requests } = await call(name, args, url => {
    const page = pageNumber(url);
    const row = { ...incident, id: id + page - 2, number: page === 1 ? 303 : incident.number };
    switch (url.pathname) {
      case path: return json(incident);
      case '/groups/82.json': return party(url);
      case '/requesters.json': return json([{ id: page + 50, email: page === 2 ? email : 'other@example.test' }], fullPageHeaders);
      case '/users.json': return json([{ id: page, email: page === 2 ? email : 'other@example.test', group_ids: [82] }], fullPageHeaders);
      case '/tasksv2.json': return json([]);
      case '/incidents.json': return url.searchParams.has('requested_by[]') ? json([incident]) : json([row], fullPageHeaders);
      case '/custom_fields.json': {
        const size = Number(url.searchParams.get('per_page'));
        const fields = Array.from({ length: 101 }, (_, index) => ({ id: index + 1, name: 'Field', type: 'Text', active: true }));
        return json(fields.slice((page - 1) * size, page * size),
          { 'X-Total-Count': '101', 'X-Total-Pages': String(Math.ceil(101 / size)), 'X-Per-Page': String(size) });
      }
      default: return json([{ id: page, name: 'Help Desk', body: 'Comment' }], fullPageHeaders);
    }
  });
  expect(requests.map(decoded)).toEqual(wire);
  expect(result.isError).not.toBe(true);
});

it.each(['swsd_list_incidents', 'swsd_list_my_incidents', 'swsd_my_queue', 'swsd_sla_risk', 'swsd_ticket_stats'])(
  '#257 %s sends the queue key and, when supplied, a separate verified personal group', async name => {
    const args = { assigned_to_group: queue, ...(['swsd_ticket_stats', 'swsd_list_my_incidents'].includes(name) ? {} : { assignee_email: email }) };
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
  const stats = await callCoverage({}, respond);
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

it('ranks exact all-token user names across upstream pages and honors assignability', async () => {
  const rows = [
    { id: 51, name: 'Alan Gilmore', email, available_for_assignment: true },
    { id: 52, name: 'Gilman Alan Jr', email, available_for_assignment: true },
    { id: 53, name: 'Gilman Alan', email, available_for_assignment: false },
    { id: 54, name: 'Gilman Alan', email, available_for_assignment: true },
  ];
  const respond: Responder = url => {
    const offset = (pageNumber(url) - 1) * 2;
    return json(rows.slice(offset, offset + 2), { 'X-Total-Count': '4', 'X-Per-Page': '2', 'X-Total-Pages': '2' });
  };
  const args = { query: ' áLAN   Gilman ', available_for_assignment_only: true, per_page: 1 };
  const { result, data, requests } = await call('swsd_list_users', args, respond);
  expect(result.isError).toBeUndefined();
  expect(requests.map(decoded)).toEqual([getPage('/users.json', 1, 100), getPage('/users.json', 2, 100)]);
  expect(data?.users).toMatchObject([{ id: 54, name: 'Gilman Alan' }]);
  expect(data?.pagination).toMatchObject({ total_scope: 'filtered', matched_total: 2, next_page: 2 });
  const next = await call('swsd_list_users', { ...args, query: 'Gilman, Alan', page: 2 }, respond);
  expect(next.data?.users).toMatchObject([{ id: 52 }]);
  expect(next.data?.pagination).toMatchObject({ total: 2, has_more: false });
  const byFirstName = await call('swsd_list_users', { query: 'Alan' }, respond);
  expect(byFirstName.data?.users).toMatchObject(rows.map(({ id }) => ({ id })));
});

it('keeps email substring search and excludes users without all of the requested name tokens', async () => {
  const { data, requests } = await call('swsd_list_users', { query: 'operator', available_for_assignment_only: true },
    url => json([{ id: 54, name: 'Gilman Alan', email, available_for_assignment: true }], capturedPaging(url, 1)));
  expect(requests[0]?.url.searchParams.has('query')).toBe(false);
  expect(data?.users).toMatchObject([{ id: 54 }]);
  expect(data?.pagination).toMatchObject({ total_scope: 'filtered', matched_total: 1 });
});

it('#260 scopes search before matching a candidate page', async () => {
  const expectedQuery = [['state[]', 'Assigned'], ['page', '2'], ['per_page', '25']];
  const { data, requests } = await call('swsd_list_incidents', { query: 'China', states: ['Assigned'], page: 2 }, url =>
    JSON.stringify([...url.searchParams]) === JSON.stringify(expectedQuery)
      ? json([incident], { 'X-Total-Count': '60' })
      : json([{ ...incident, state: 'Closed', description: 'Other topic' }]));
  expect([...requests[0]!.url.searchParams]).toEqual(expectedQuery);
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
  const assigned = { ...scoped, id: id + 1, assignee: { email } };
  const { data, requests } = await call('swsd_list_incidents', {
    created_by_email: email, unassigned: true, subcategories: ['applications'], origins: ['PORTAL'],
    custom_field: { name: 'flag', value: false }, query: 'adobe china', query_match: 'all',
  }, url => party(url) ?? (url.pathname === '/incidents.json'
    ? json([scoped, { ...assigned, assignee: undefined }], capturedPaging(url, 2)) : json({ incident: assigned })));
  expect(requests.find(({ url }) => url.pathname === '/incidents.json')?.url.searchParams.getAll('created_by[]')).toEqual(['52']);
  expect(data?.pagination).toMatchObject({ matched_total: 1 });
  expect(data?.incidents).toEqual([expect.objectContaining({
    id, group: 'Help Desk', created_by_email: email, origin: 'Portal', subcategory: 'Applications',
  })]);
});

it('#262 discovers cross-ticket tasks and projects their long-layout parent', async () => {
  const expectedQuery = [['assigned_to[]', '82'], ['state[]', 'Assigned'], ['layout', 'long'], ['page', '1'], ['per_page', '25']];
  const { data, requests } = await call('swsd_list_tasks', { assignee_email: email, states: ['Assigned'] }, url => {
    const identity = party(url);
    if (identity) return identity;
    const scoped = JSON.stringify([...url.searchParams]) === JSON.stringify(expectedQuery);
    return json([{ id: 14, name: 'Check', state: scoped ? 'Assigned' : 'Closed', assignee: { email }, parent: { incident } }]);
  });
  expect(requests.at(-1)?.url.pathname).toBe('/tasksv2.json');
  expect([...requests.at(-1)!.url.searchParams]).toEqual(expectedQuery);
  expect(data?.tasks).toEqual([expect.objectContaining({ parent: { type: 'incident', id, number: 304, name: 'Adobe request' } })]);
});

it('#262 searches hardware with the literal prefix and accepts its documented wrapper', async () => {
  const { data, requests } = await call('swsd_list_hardware_assets', { query: 'Think*' }, () => json([{ hardware: { id: 18, name: 'ThinkPad' } }]));
  expect(requests[0]?.url.searchParams.get('query')).toBe('Think*');
  expect(data).toEqual(expect.objectContaining({ hardware_assets: [expect.objectContaining({ id: 18 })] }));
});

const statelessLists = [
  { tool: 'swsd_list_incidents', key: 'incidents', endpoint: '/incidents.json',
    args: { assigned_to_group: queue, states: ['Assigned'], query: 'onlyfinal specialterm', query_match: 'all' },
    wire: { 'assigned_to_group[]': String(queue), 'state[]': 'Assigned' },
    row: (id: number, name: string) => ({ ...incident, id, name }) },
  { tool: 'swsd_list_users', key: 'users', endpoint: '/users.json',
    args: { available_for_assignment_only: true }, wire: {},
    row: (id: number, name: string, final: boolean) => ({ user: { id, name, email, available_for_assignment: final } }) },
  { tool: 'swsd_list_tasks', key: 'tasks', endpoint: '/tasksv2.json', args: { assignee_email: email, states: ['Assigned'] },
    wire: { 'assigned_to[]': String(personalGroup), 'state[]': 'Assigned', layout: 'long' },
    row: (id: number, name: string) => ({ id, name, state: 'Assigned', assignee: { email, is_user: true }, parent: { incident } }) },
  { tool: 'swsd_list_hardware_assets', key: 'hardware_assets', endpoint: '/hardwares.json',
    args: { query: 'Device*' }, wire: { query: 'Device*' },
    row: (id: number, name: string) => ({ hardware: { id, name } }) },
];

it.each([
  { page: 1, explicit: false, visited: [1, 2] },
  { page: 2, explicit: false, visited: [2, 3] },
  { page: 2, explicit: true, visited: [2] },
])('stops the size-one SLA walk from page $page with explicit bounds=$explicit', async ({ page, explicit, visited }) => {
  const { result, data, requests } = await call('swsd_sla_risk', { page, per_page: 1, max_results: 100 }, url =>
    json(pageNumber(url) <= 2 ? [{ ...incident, id: id + pageNumber(url) }] : [],
      { 'X-Total-Count': '2', 'X-Per-Page': '1', ...(explicit ? { 'X-Total-Pages': '2' } : {}) }));
  expect(result.isError).not.toBe(true);
  expect(requests.map(({ url }) => pageNumber(url))).toEqual(visited);
  expect(data?.pagination).toMatchObject({ page: visited.at(-1), has_more: false });
  expect(PaginationOutput.parse(data?.pagination).next_page).toBeUndefined();
  expect(data?.scan).toMatchObject({
    pages_scanned: visited.length, earlier_pages_excluded: page > 1, unscanned_candidates_remain: false, incomplete: false,
  });
});

it('round 5 flags a bounded SLA walk cut off at the input limit', async () => {
  const { result, data, requests } = await call('swsd_sla_risk', { page: 9999, per_page: 1, max_results: 100 }, url =>
    json([{ ...incident, id: id + pageNumber(url) }], { 'X-Total-Count': '10001', 'X-Per-Page': '1' }));
  expect(result.isError).not.toBe(true);
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([9999, 10_000]);
  expect(data?.pagination).toMatchObject({ page: 10_000, has_more: false, page_limit_reached: true });
  expect(PaginationOutput.parse(data?.pagination).next_page).toBeUndefined();
  expect(data?.scan).toMatchObject({ pages_scanned: 2, unscanned_candidates_remain: true, incomplete: false, truncated: true });
});

it.each(statelessLists.flatMap(list => [false, true].map(explicit => ({ ...list, explicit }))))(
  '$tool resolves a full size-one page two with explicit bounds=$explicit', async ({ tool, endpoint, args, row, explicit }) => {
    const { result, data, requests } = await call(tool, { ...args, page: 2, per_page: 100 }, url =>
      url.pathname === endpoint ? json([row(id, 'Device operator onlyfinal specialterm', true)],
        { 'X-Total-Count': '2', 'X-Per-Page': '1', ...(explicit ? { 'X-Total-Pages': '2' } : {}) }) : party(url));
    expect(result.isError).not.toBe(true);
    expect(requests.filter(({ url }) => url.pathname === endpoint).map(({ url }) => pageNumber(url))).toEqual([2]);
    expect(data?.pagination).toMatchObject({ page: 2, per_page: 1, has_more: !explicit });
    expect(PaginationOutput.parse(data?.pagination).next_page).toBe(explicit ? undefined : 3);
  },
);

it.each([
  { total: '10000', bounds: { 'X-Total-Pages': '10000' }, remaining: false },
  { total: '10000', bounds: {}, remaining: true },
  { total: '10001', bounds: {}, remaining: true },
])('returns valid incident pagination at the input limit (total=$total, bounds=$bounds)', async ({ total, bounds, remaining }) => {
  const { result, data, requests } = await call('swsd_list_incidents', { page: 10_000, per_page: 1 }, () =>
    json([incident], { 'X-Total-Count': total, 'X-Per-Page': '1', ...bounds } as HeadersInit));
  expect(result.isError).not.toBe(true);
  expect(requests.map(decoded)).toEqual([getPage('/incidents.json', 10_000, 1)]);
  expect(data?.pagination).toMatchObject({ page: 10_000, has_more: false });
  expect(PaginationOutput.parse(data?.pagination).next_page).toBeUndefined();
  if (remaining) expect(data?.pagination).toHaveProperty('page_limit_reached', true);
  else expect(data?.pagination).not.toHaveProperty('page_limit_reached');
  expect(data?.scan).toMatchObject({ unscanned_candidates_remain: remaining });
});

const iteratorCases = [
  { scenario: 'short middle page', pageSizes: [25, 24, 1], per_page: 25, explicitPages: [1, 3], visitedPages: [1, 2, 3] },
  { scenario: 'cap without size header', pageSizes: [25, 25, 1], per_page: 100, explicitPages: [], visitedPages: [1, 2, 3, 4] },
  { scenario: 'ragged four pages', pageSizes: [25, 24, 25, 1], per_page: 25, explicitPages: [1, 2], visitedPages: [1, 2, 3, 4, 5] },
];

it.each(statelessLists.flatMap(list => iteratorCases.map(testCase => ({ ...list, ...testCase }))))(
  'follows $tool next_page to the final match with $scenario',
  async ({ tool, key, endpoint, args, wire, row, pageSizes, per_page, explicitPages, visitedPages }) => {
    const total = pageSizes.reduce((sum, size) => sum + size, 0);
    const targetId = id + total;
    const respond: Responder = url => {
      if (url.pathname !== endpoint) return party(url);
      const page = pageNumber(url);
      const offset = pageSizes.slice(0, page - 1).reduce((sum, size) => sum + size, 0);
      const headers: Record<string, string> = { 'X-Total-Count': String(total) };
      if (explicitPages.length > 0) {
        headers['X-Per-Page'] = '25';
        if (explicitPages.includes(page)) headers['X-Total-Pages'] = String(pageSizes.length);
      }
      return json(Array.from({ length: pageSizes[page - 1] ?? 0 }, (_, index) => {
        const rowId = id + offset + index + 1;
        return row(rowId, rowId === targetId ? 'Device operator onlyfinal specialterm' : 'Device operator', rowId === targetId);
      }), headers);
    };

    const visited: number[] = [];
    const foundOn: number[] = [];
    let page = 1;
    for (;;) {
      const { result, data, requests } = await call(tool, { ...args, page, per_page }, respond);
      expect(result.isError).not.toBe(true);
      expect(requests.filter(request => request.url.pathname === endpoint).map(decoded))
        .toEqual([getPage(endpoint, page, per_page, wire)]);
      const pagination = data?.pagination as { has_more: boolean; next_page?: number; matched_total?: number | null };
      visited.push(page);
      if ((data?.[key] as { id: number }[]).some(item => item.id === targetId)) foundOn.push(page);
      if (key === 'incidents' || key === 'users') expect(pagination.matched_total).toBeNull();
      if (key !== 'hardware_assets') expect(data?.scan).toMatchObject({ unscanned_candidates_remain: pagination.has_more });
      if (!pagination.has_more) {
        expect(pagination.next_page).toBeUndefined();
        break;
      }
      expect(page).toBeLessThan(visitedPages.length);
      expect(pagination.next_page).toBe(page + 1);
      page = pagination.next_page!;
    }
    expect(visited).toEqual(visitedPages);
    expect(foundOn).toEqual([pageSizes.length]);
  },
);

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

it('#259 fails a directory search with more than 10,000 candidates', async () => {
  const { result, requests } = await call('swsd_list_groups', { query: 'desk' }, () =>
    json([{ id: 31, name: 'Help Desk' }], { 'X-Total-Count': '10001' }));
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
      ? json([{ ...incident, id: id + 1, number: 402, name: 'Mentions 304' }], { 'X-Total-Pages': '2' })
      : json([incident], { 'X-Total-Pages': '2' });
  });
  expect(result.isError).not.toBe(true);
  expect(requests.map(({ url }) => url.pathname)).toEqual(['/incidents.json', '/incidents.json', path]);
});

it('verifies a later exact incident number across short headerless search pages', async () => {
  const { data, requests } = await call('swsd_get_incident', { id: incident.number }, url => {
    if (url.pathname === path) return json(incident);
    const page = pageNumber(url);
    return json(page === 1 ? [{ ...incident, id: id + 1, number: 402 }] : page === 2 ? [incident] : []);
  });
  expect(data).toMatchObject({ incident: { id } });
  expect(requests.slice(0, 3).map(({ url }) => [url.pathname, url.searchParams.get('query'), pageNumber(url)]))
    .toEqual([1, 2, 3].map(page => ['/incidents.json', String(incident.number), page]));
  expect(requests[3]?.url.pathname).toBe(path);
});

it('rejects a solution display number shared by two short headerless search pages', async () => {
  const { result, requests } = await call('swsd_get_solution', { id: 304 }, url =>
    json([{ id: id + pageNumber(url), number: 304, name: 'Example article' }]));
  expect(result.isError).toBe(true);
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringContaining('Multiple solution records') })]);
  expect(requests.map(({ url }) => [url.pathname, url.searchParams.get('query'), pageNumber(url)]))
    .toEqual([1, 2].map(page => ['/solutions.json', '304', page]));
});

it('keeps the number lookup budget error when headerless search never establishes uniqueness', async () => {
  const { result, requests } = await call('swsd_get_incident', { id: 304 }, url => {
    const page = pageNumber(url);
    return json([{ id: id + page, number: page === 1 ? 304 : 400 + page, name: 'Example incident' }]);
  });
  expect(result.isError).toBe(true);
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringContaining('within the search limit') })]);
  expect(requests.map(({ url }) => url.pathname)).toEqual(Array(10).fill('/incidents.json'));
});

it.each([true, false])('finds both overlapping changes with short pages (headers=%s)', async withHeaders => {
  const args = { kinds: ['change'], from: '2026-11-10', to: '2026-11-11', per_page: 25 };
  const { data, requests } = await call('swsd_change_calendar', args, url => {
    const page = pageNumber(url);
    const headers = withHeaders ? { 'x-total-count': '2', 'x-total-pages': '2', 'x-per-page': '25' } : undefined;
    return json(page > 2 ? [] : [{ id: page, name: `Example change ${page}`, group_assignee: { id: queue, name: 'Example team' },
      planned_start_at: '2026-11-10T09:00:00Z', planned_end_at: '2026-11-10T11:00:00Z' }], headers);
  });
  expect(data).toMatchObject({ items: [{ id: 1 }, { id: 2 }], conflict_count: 1, scan: { truncated: false } });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual(withHeaders ? [1, 2] : [1, 2, 3]);
});

it('discovers attachments on later short headerless comment pages', async () => {
  const { data, requests } = await call('swsd_get_incident_attachment', { id }, url => {
    if (url.pathname === path) return json({ id, name: 'Example incident' });
    const page = pageNumber(url);
    return json(page > 2 ? [] : [{ id: page, body: page === 2 ? '<img src="/attachments/example/image.png">' : 'Example comment' }]);
  });
  expect(data?.attachments).toEqual([expect.objectContaining({ source: 'comment_inline', comment_id: 2 })]);
  expect(requests.filter(({ url }) => url.pathname.endsWith('/comments.json')).map(({ url }) => pageNumber(url))).toEqual([1, 2, 3]);
});

it('finds a warranty on a later short headerless page before preparing a dry-run preview', async () => {
  const { data, requests } = await call('swsd_delete_hardware_warranty', { hardware_id: id, warranty_id: 2 }, url =>
    json({ warranties: [{ id: pageNumber(url), service: 'Example warranty' }] }), 'dry-run');
  expect(data).toMatchObject({ dry_run: true, would_delete: { id: 2 } });
  expect(requests.map(({ url, method }) => [pageNumber(url), method])).toEqual([[1, 'GET'], [2, 'GET']]);
});

it.each([
  ['swsd_list_hardware_assets', {}, 'hardware_assets'],
  ['swsd_list_record_tasks', { record_type: 'problems', record_id: id }, 'tasks'],
] as const)('offers a continuation on a short headerless %s page', async (tool, args, key) => {
  const wire: Responder = url => json(pageNumber(url) < 3 ? [{ id: pageNumber(url), name: 'Example task' }] : []);
  const first = await call(tool, args, wire);
  expect(first.data).toMatchObject({ [key]: [{ id: 1 }], pagination: { has_more: true, next_page: 2 } });
  const second = await call(tool, { ...args, page: (first.data?.pagination as { next_page: number }).next_page }, wire);
  expect(second.data).toMatchObject({ [key]: [{ id: 2 }], pagination: { has_more: true, next_page: 3 } });
  const last = await call(tool, { ...args, page: (second.data?.pagination as { next_page: number }).next_page }, wire);
  expect(last.data).toMatchObject({ [key]: [], pagination: { has_more: false } });
});

it.each(['swsd_list_hardware_assets', 'swsd_list_problems'])('%s rejects an explicit next link after exhausting the advertised count', async tool => {
  const { result, data } = await call(tool, {}, () => json([{ id: 1, name: 'Example record' }], {
    'x-total-count': '1', link: '<?page=2>; rel="next"',
  }));
  expect(result.isError).toBe(true);
  expect(data).toBeUndefined();
});

it('rejects an empty advertised hardware page but accepts empty pages beyond the range', async () => {
  const wire: Responder = () => json([], { 'x-total-count': '2', 'x-total-pages': '2', 'x-per-page': '2' });
  const invalid = await call('swsd_list_hardware_assets', { page: 2, per_page: 2 }, wire);
  expect(invalid.result.isError).toBe(true);
  const beyond = await call('swsd_list_hardware_assets', { page: 3, per_page: 2 }, wire);
  expect(beyond.data?.pagination).toMatchObject({ total: 2, has_more: false });
});

it.each([
  ['swsd_list_hardware_assets', {}],
  ['swsd_list_incident_tasks', { incident_id: id }],
  ['swsd_list_record_tasks', { record_type: 'problems', record_id: id }],
  ['swsd_list_time_tracks', { object_type: 'incidents', id }],
  ['swsd_list_incident_comments', { incident_id: id }],
  ['swsd_get_record_audits', { object_type: 'incidents', id }],
] as const)('%s rejects unreadable and duplicate wire identities', async (tool, args) => {
  for (const identity of [{}, { id: '9e0', uuid: ' ' }, { id: '9', uuid: 'example-audit' }]) {
    const { result, data } = await call(tool, args, () => json([
      { id: 9, uuid: 'example-audit', name: 'First row' }, { name: 'Second row', ...identity },
    ], { 'x-total-count': '2', 'x-total-pages': '1' }));
    expect(result.isError).toBe(true);
    expect(data).toBeUndefined();
  }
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
  const { data } = await callCoverage({}, url => json([
    url.searchParams.has('updated_to')
      ? { ...incident, updated_at: 'invalid', created_at: 'invalid', state: 'Closed' }
      : incident,
  ], { 'X-Total-Count': '1' }));
  expect(data?.scanned).toMatchObject({ counts: { total: 1, open: 1 } });
  expect(data?.totals).toMatchObject({ total: null, created_in_window: 1 });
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
  const { data } = await call(tool, {},
    () => json([{ [key]: { id: 34, name: 'Wrapped row' } }, { id: 35, name: 'Flat row' }]));
  expect(data?.[output]).toEqual([expect.objectContaining({ id: 34 }), expect.objectContaining({ id: 35 })]);
});

it('visits explicit custom-field continuation pages before reporting an exact total', async () => {
  const { data, requests } = await call('swsd_describe_custom_fields', {}, url => {
    const page = Number(url.searchParams.get('page'));
    return json([{ id: page, name: 'Custom field ' + String(page), type: 'Text', active: true }],
      { 'X-Total-Pages': '2' });
  });
  expect(requests.map(({ url }) => url.searchParams.get('page'))).toEqual(['1', '1', '2']);
  expect(data?.pagination).toMatchObject({ total: 2 });
});

it('rejects a calendar page when SWSD advertises a gap in continuation', async () => {
  const { result, requests } = await call('swsd_change_calendar', { kinds: ['change'] }, () =>
    json([{ id: 25, name: 'Change without schedule' }],
      { Link: '</changes.json?page=3>; rel="next"' }));
  expect(requests).toHaveLength(1);
  expect(result.isError).toBe(true);
});

it('reports a truncated stats scan instead of skipping a missing date-stream page', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-06T00:00:00Z'));
  const { data, requests } = await callCoverage({}, url =>
    json([incident], url.searchParams.has('created_from')
      ? { Link: '</incidents.json?page=3>; rel="next"' } : { 'X-Total-Count': '1' }));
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

it.each([
  'first@example.test, Second <second@example.test>',
  'Second <second@example.test> trailing',
])('review 1 refuses an ambiguous CC entry before writing any fields (%s)', async cc => {
  const { result, requests } = await call('swsd_update_incident', { id, name: 'Edited', cc: ['new@example.test'] },
    (_url, init) => json({ ...incident, cc: init?.method === 'PUT' ? JSON.parse(String(init.body)).incident.cc : [cc] }));
  expect(result.isError).toBe(true);
  expect(requests.map(({ method }) => method)).toEqual(['GET']);
});

it('review 1 preserves a mailbox with a quoted name containing a comma', async () => {
  const { data } = await call('swsd_update_incident', { id, cc: ['new@example.test'] },
    () => json({ ...incident, cc: ['"Second, \\"Sam\\"" <second@example.test>'] }), 'dry-run');
  expect(data?.request).toMatchObject({ body: { incident: { cc: ['second@example.test', 'new@example.test'] } } });
});

it.each([
  [[{ id: 45, number: 12 }, { id: 46 }], 12],
  [[{ id: 45, number: 12 }, { id: 45 }], 13],
])('review 2 rejects conflicting relation identities including hydrated links (%j)', async (changes, hydratedNumber) => {
  const { result, requests } = await call('swsd_link_records_to_incident', { incident_id: id, change_numbers: [15] }, (url, init) => {
    if (url.pathname.startsWith('/changes/')) {
      return json({ change: { id: Number(url.pathname.match(/\d+/)?.[0]), number: hydratedNumber } });
    }
    return json({ ...incident, changes: init?.method === 'PUT' ? JSON.parse(String(init.body)).incident.changes : changes });
  });
  expect(result.isError).toBe(true);
  expect(requests.every(({ method }) => method === 'GET')).toBe(true);
});

it('review 2 accepts identical links and keeps their association during verification', async () => {
  const { result, requests } = await call('swsd_link_records_to_incident', { incident_id: id, change_numbers: [15] },
    (_url, init) => json({ ...incident, changes: init?.method === 'PUT'
      ? [{ id: 45, number: 12 }, { id: 46, number: 15 }]
      : [{ id: 45, number: 12 }, { id: 45, number: 12 }] }));
  expect(result.isError).not.toBe(true);
  expect(JSON.parse(String(requests.at(-1)?.body))).toEqual({ incident: { changes: [{ number: 12 }, { number: 15 }] } });
});

it.each([
  [[], ['Closed', 'Resolved']], [['New', 'Assigned'], []], [['New'], ['Closed']], [[], []],
])('review 3 applies and echoes both problem state filters independently (%j, %j)', async (state, state_is_not) => {
  const { data, requests } = await call('swsd_list_problems', { state, state_is_not }, url => json(
    url.searchParams.getAll('state_is_not[]').includes('Closed') ? [] : [{ id, name: 'Problem', state: 'Closed' }],
  ));
  expect(requests[0]?.url.searchParams.getAll('state[]')).toEqual([]);
  expect(requests[0]?.url.searchParams.getAll('state_is_not[]')).toEqual([]);
  expect(data?.applied_filters).toEqual({ ...(state.length && { state }), ...(state_is_not.length && { state_is_not }) });
});

it.each([
  ['swsd_list_incidents', false], ['swsd_list_my_incidents', true], ['swsd_my_queue', true],
  ['swsd_sla_risk', false], ['swsd_list_tasks', false],
])('review 4 normalizes and deduplicates mixed user group IDs through %s', async (name, byId) => {
  const { result, requests } = await call(name, byId ? {} : { assignee_email: email }, url => {
    if (url.pathname === '/users/54.json' || url.pathname === '/users.json') {
      const user = { id: 54, email, group_ids: ['82', 82] };
      return url.pathname === '/users.json' ? json([{ user }], capturedPaging(url, 1)) : json({ user });
    }
    return party(url) ?? json([]);
  });
  expect(result.isError).not.toBe(true);
  expect(requests.map(({ url }) => url.pathname)).toEqual([
    byId ? '/users/54.json' : '/users.json', '/groups/82.json', name === 'swsd_list_tasks' ? '/tasksv2.json' : '/incidents.json',
  ]);
  expect(requests.at(-1)?.url.searchParams.getAll('assigned_to[]')).toEqual(['82']);
});

it.each(['created_by_email', 'requester_email'])('review 5 rejects an incomplete %s lookup instead of returning zero', async key => {
  const { result, requests } = await call('swsd_list_incidents', { [key]: email }, () => json([], { 'X-Total-Count': '1' }));
  expect(result.isError).toBe(true);
  expect(requests.map(({ url }) => url.pathname)).toEqual(['/requesters.json']);
});

it('review 5 distinguishes a completed unknown lookup from a lost requester page', async () => {
  const unknown = await call('swsd_list_incidents', { requester_email: email }, () => json([]));
  expect(unknown.data?.pagination).toMatchObject({ matched_total: 0 });
  const incomplete = await call('swsd_list_incidents', { requester_email: email }, url =>
    url.searchParams.get('page') === '1'
      ? json([{ id: 52, description: email }], { 'X-Total-Pages': '3' })
      : json([]));
  expect(incomplete.result.isError).toBe(true);
  expect(incomplete.requests.map(({ url }) => url.pathname)).toEqual(['/requesters.json', '/requesters.json']);
});

it.each([{ rows: [] }, { rows: [{ id: 55, email, group_ids: [82] }] }])(
  'review 5 fails authenticated fallback with missing or conflicting user ($rows)', async ({ rows }) => {
  const { result, requests } = await call('swsd_list_my_incidents', {}, url => {
    if (url.pathname === '/users/54.json') return json({ user: { id: 54, email } });
    if (url.pathname === '/users.json') return json(rows, capturedPaging(url, rows.length));
    return party(url) ?? json([incident]);
  });
  expect(result.isError).toBe(true);
  expect(requests.map(({ url }) => url.pathname)).toEqual(['/users/54.json', '/users.json']);
});

it.each([
  ['swsd_list_incident_tasks', { incident_id: id }, '/incidents/180000007/tasks.json'],
  ['swsd_list_record_tasks', { record_type: 'problems', record_id: id }, '/problems/180000007/tasks.json'],
  ['swsd_list_hardware_warranties', { hardware_id: id }, '/hardwares/180000007/warranties.json'],
] as const)('review 23 uses validated MCP page defaults for %s', async (tool, args, collection) => {
  const valid = await call(tool, args, () => json([]));
  expect(valid.requests[0]?.url).toMatchObject({ pathname: collection, search: '?page=1&per_page=25' });
  expect(valid.data?.pagination).toMatchObject({ page: 1, per_page: 25 });
  const invalid = await call(tool, { ...args, page: 0 }, () => json([]));
  expect(invalid.result.isError).toBe(true);
  expect(invalid.requests).toEqual([]);
});

it('review 5 accepts complete memberships for the same authenticated user', async () => {
  const { result, requests } = await call('swsd_list_my_incidents', {}, url => url.pathname === '/users/54.json'
    ? json({ user: { id: 54, email } }) : party(url) ?? json([incident]));
  expect(result.isError).not.toBe(true);
  expect(requests.at(-1)?.url.searchParams.getAll('assigned_to[]')).toEqual(['82']);
});

it.each([
  { assignee: { email, is_user: false, group_id: 31 } },
  { assignee: { email, group_id: 31 } },
  { is_complete: true },
])('review 6 refuses contradictory task assignee or projected state (%j)', async fields => {
  const { result, requests } = await call('swsd_list_tasks', { assignee_email: email, states: ['Assigned'] }, url =>
    party(url) ?? json([{ id: 14, name: 'Check', state: 'Assigned', assignee: { email }, ...fields }]));
  expect(requests.at(-1)?.url.searchParams.getAll('assigned_to[]')).toEqual(['82']);
  expect(result.isError).toBe(true);
});

it.each([undefined, 'dry-run'] as const)('review 7 rejects an unverifiable link batch before PUT or preview (%s)', async mode => {
  const change_numbers = Array.from({ length: 26 }, (_, i) => i + 1);
  let written = false;
  const { result, requests } = await call('swsd_link_records_to_incident', { incident_id: id, change_numbers }, (url, init) => {
    if (url.pathname.startsWith('/changes/')) {
      const childId = Number(url.pathname.match(/\d+/)?.[0]);
      return json({ change: { id: childId, number: childId - 190000000 } });
    }
    if (init?.method === 'PUT') written = true;
    return json({ ...incident, changes: written ? change_numbers.map(number =>
      ({ id: 190000000 + number, href: '/changes/' + (190000000 + number) })) : [] });
  }, mode);
  expect(result.isError).toBe(true);
  expect(requests.every(({ method }) => method === 'GET')).toBe(true);
});

it('review 7 rejects overflow of the merged hardware collection', async () => {
  const assets = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, href: '/hardwares/' + (i + 1) }));
  const { result, requests } = await call('swsd_link_records_to_incident', { incident_id: id, hardware_ids: [1001] },
    () => json({ ...incident, assets }), 'dry-run');
  expect(result.isError).toBe(true);
  expect(requests.map(({ method }) => method)).toEqual(['GET']);
});

it.each([24, 25])('review 7 preflights the merged verification budget with %s requested changes', async count => {
  const change_numbers = Array.from({ length: count }, (_, i) => i + 2);
  const { result, requests } = await call('swsd_link_records_to_incident', { incident_id: id, change_numbers }, (url, init) => {
    if (url.pathname.startsWith('/changes/')) {
      const childId = Number(url.pathname.match(/\d+/)?.[0]);
      return json({ change: { id: childId, number: childId - 190000000 } });
    }
    return json({ ...incident, changes: init?.method === 'PUT'
      ? [1, ...change_numbers].map(number => ({ id: 190000000 + number }))
      : [{ id: 190000001, number: 1 }] });
  });
  if (count === 24) {
    expect(result.isError).not.toBe(true);
    expect(requests.filter(({ method }) => method === 'PUT')).toHaveLength(1);
    expect(requests.filter(({ url }) => url.pathname.startsWith('/changes/'))).toHaveLength(25);
  } else {
    expect(result.isError).toBe(true);
    expect(requests.map(({ method }) => method)).toEqual(['GET']);
  }
});

it.each(['release_numbers', 'configuration_item_ids'])('review 8 rejects %s before a partial link write', async key => {
  const { result, requests } = await call('swsd_link_records_to_incident', { incident_id: id, change_numbers: [5], [key]: [2] },
    (_url, init) => json({ ...incident, changes: init?.method === 'PUT' ? [{ number: 5 }] : [] }));
  expect(result.isError).toBe(true);
  expect(requests).toEqual([]);
});

it.each([false, true])('review 9 checks assignee-only PUT and attempts one readback (verified=%s)', async verified => {
  const { result, requests } = await call('swsd_assign_incident', { id, assignee_email: email },
    (_url, init) => json({ ...incident, assignee: { email: verified && init?.method === 'GET' ? email : 'other@example.test' } }));
  expect(requests.map(({ method }) => method)).toEqual(['PUT', 'GET']);
  expect(result.isError ?? false).toBe(!verified);
  if (!verified) expect(result.content).toEqual([expect.objectContaining({ text: expect.stringMatching(/outcome unverified/i) })]);
});

it.each(['swsd_list_incidents', 'swsd_update_incident'])('review 11 blocks redirects from authenticated %s requests', async name => {
  const { result, requests } = await call(name, name === 'swsd_update_incident' ? { id, name: 'Edited' } : {}, () =>
    new Response(null, { status: 307, headers: { location: 'https://redirect.example.test/' } }));
  expect(requests).toHaveLength(1);
  expect(requests[0]?.redirect).toBe('manual');
  expect(result.isError).toBe(true);
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringMatching(/redirect.*not followed/i) })]);
});

it.each(['X-Total-Pages', 'Link'])('review 12 retains directory page bounds after %s disappears', async header => {
  const first = header === 'Link' ? { Link: '<?page=2>; rel="next", <?page=3>; rel="last"' } : { 'X-Total-Pages': '3' };
  const { data, requests } = await call('swsd_list_roles', { query: 'desk' }, url => {
    const page = Number(url.searchParams.get('page'));
    return json([{ id: page, name: 'Desk ' + page }], page === 1 ? first as HeadersInit : undefined);
  });
  expect(requests.map(({ url }) => url.searchParams.get('page'))).toEqual(['1', '2', '3']);
  expect(data?.pagination).toMatchObject({ total: 3 });
});

it.each([true, false])('review 12 does not claim an exact SLA match count after a repeated page (no due=%s)', async include_no_due_date => {
  const { data, requests } = await call('swsd_sla_risk', { max_results: 5, include_no_due_date }, url =>
    json([incident], url.searchParams.get('page') === '1' ? { 'X-Total-Count': '2', 'X-Per-Page': '1' } : {}));
  expect(requests).toHaveLength(2);
  expect(data?.pagination).toMatchObject({ total: undefined, matched_total: null });
  expect(data?.scan).toMatchObject({ truncated: true, matches_scanned: 1 });
});

it.each([['password', '<p>pass<strong>word</strong></p>'], ['café', '<p>Caf&eacute;</p>']])(
  'review 14 finds visible HTML text for %s', async (query, description) => {
    const { data, requests } = await call('swsd_list_incidents', { query, states: ['Assigned'] }, () => json([
      { ...incident, description },
      { ...incident, id: id + 1, description: '<p>pass</p><p>word</p><style>café</style><script>password</script>' },
    ]));
    expect(requests[0]?.url.searchParams.get('query')).toBeNull();
    expect(data?.incidents).toEqual([expect.objectContaining({ id })]);
  });

it('review 15 preserves submillisecond cutoff precision and refuses invalid row timestamps', async () => {
  const { data, requests } = await call('swsd_list_incidents', {
    updated_from: '2026-02-28T01:00:00.0009+01:00', created_to: '2026-03-01T00:00:00.0009Z',
  }, () => json([
    { ...incident, id: id + 1, updated_at: '2026-02-28T00:00:00.0000Z' },
    { ...incident, id: id + 2, updated_at: '2026-02-30T00:00:00Z' },
    { ...incident, updated_at: '2026-02-27T23:00:00.0009000-01:00' },
  ]));
  expect(requests[0]?.url.searchParams.get('updated_from')).toBe('2026-02-27');
  expect(requests[0]?.url.searchParams.get('created_to')).toBe('2026-03-01T00:00:00.0009Z');
  expect(data?.applied_filters).toMatchObject({ updated_from: '2026-02-28T00:00:00.0009Z' });
  expect(data?.incidents).toEqual([expect.objectContaining({ id })]);
});

it('review 15 rejects a reversed range even when fractions use different widths', async () => {
  const { result, requests } = await call('swsd_list_incidents', {
    created_from: '2026-02-28T00:00:00.0009Z', created_to: '2026-02-28T00:00:00.000Z',
  }, () => json([]));
  expect(result.isError).toBe(true);
  expect(requests).toEqual([]);
});

it('review 15 retains exact stats window bounds and membership', async () => {
  const { data, requests } = await callCoverage({
    from: '2026-11-03T00:00:00.0009Z', to: '2026-11-03T00:00:00.0012Z',
  }, url => json(url.searchParams.has('updated_to') ? [] : [
    { ...incident, id: id + 1, created_at: '2026-11-03T00:00:00.0000Z' },
    { ...incident, id: id + 2, created_at: '2026-11-03T00:00:00.0012Z' },
    { ...incident, created_at: '2026-11-03T00:00:00.0011Z' },
  ], { 'X-Total-Count': url.searchParams.has('updated_to') ? '0' : '3' }));
  expect(requests[0]?.url.searchParams.get('created_from')).toBe('2026-11-03T00:00:00.0009Z');
  expect(requests[1]?.url.searchParams.get('updated_to')).toBe('2026-11-03T00:00:00.0012Z');
  expect(data?.totals).toMatchObject({ total: 1, created_in_window: 1 });
});

it('review 16 preserves apostrophes in single-term native and scoped all-word searches', async () => {
  const args = { query: "'tis", query_match: 'all' };
  const native = await call('swsd_list_incidents', args, () => json([]));
  const scoped = await call('swsd_list_incidents', { ...args, states: ['Assigned'] },
    () => json([{ ...incident, name: "'tis" }, { ...incident, id: id + 1, name: 'This is a tissue' }]));
  expect(native.requests[0]?.url.searchParams.get('query')).toBe("'tis");
  expect(scoped.requests[0]?.url.searchParams.get('query')).toBeNull();
  expect(scoped.data?.incidents).toEqual([expect.objectContaining({ id })]);
});

it.each(['unpaged', 'unpaged with count', 'paged'])('review 17 finds all 21 custom fields (%s)', async mode => {
  const fields = Array.from({ length: 21 }, (_, i) => ({ id: i + 1, name: 'Field ' + (i + 1), type: 'Text', active: true }));
  const { data, requests } = await call('swsd_describe_custom_fields', {}, url => {
    if (mode !== 'paged') return json(fields, mode === 'unpaged with count' ? { 'X-Total-Count': '21' } : {});
    const size = Number(url.searchParams.get('per_page'));
    const page = Number(url.searchParams.get('page'));
    return json(fields.slice((page - 1) * size, page * size),
      { 'X-Total-Count': '21', 'X-Total-Pages': String(Math.ceil(21 / size)), 'X-Per-Page': String(size) });
  });
  expect(requests.map(({ url }) => url.searchParams.toString())).toEqual(
    mode === 'paged' ? ['per_page=1&page=1', 'page=1&per_page=100']
      : mode === 'unpaged' ? ['per_page=1&page=1', 'page=2&per_page=1'] : ['per_page=1&page=1']);
  expect(data?.pagination).toMatchObject({ total: 21 });
});

it.each([undefined, '1'])('review 18 counts wrapped warranties while honoring explicit page counts (%s)', async pages => {
  const respond: Responder = url => json({ warranties: url.searchParams.get('page') === '1'
    ? Array.from({ length: 25 }, (_, i) => ({ id: i + 1, service: 'Covered asset' }))
    : [{ id: 34, service: 'Target warranty' }] }, pages ? { 'X-Total-Pages': pages } : undefined);
  const listing = await call('swsd_list_hardware_warranties', { hardware_id: id }, respond);
  expect(listing.data?.pagination).toMatchObject({ has_more: !pages });
  const preview = await call('swsd_delete_hardware_warranty', { hardware_id: id, warranty_id: 34 }, respond);
  expect(preview.requests.map(({ url }) => url.searchParams.get('page'))).toEqual(pages ? ['1'] : ['1', '2']);
  if (pages) expect(preview.result.isError).toBe(true);
  else expect(preview.data?.would_delete).toMatchObject({ id: 34 });
});

it('review 19 preserves caller spelling for the legacy exact-email request', async () => {
  const { requests, data } = await call('swsd_list_users', { email: 'Operator@example.test' },
    () => json([{ id: 54, name: 'Operator', email }]));
  expect(requests[0]?.url.searchParams.get('email')).toBe('Operator@example.test');
  expect(data?.users).toEqual([expect.objectContaining({ id: 54 })]);
});

it('review 21 returns the known incident ID for an unverified create without another POST', async () => {
  const { result, requests } = await call('swsd_create_incident', { name: 'New', requester_email: email }, () =>
    json({ ...incident, requester: { email: 'other@example.test' } }));
  expect(requests.map(({ method }) => method)).toEqual(['POST', 'GET']);
  expect(result.isError).toBe(true);
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringMatching(/swsd_get_incident.*180000007/) })]);
});

it.each([false, true])('review 24 keeps native search with page-local-only filters (server scope=%s)', async scoped => {
  const { data, requests } = await call('swsd_list_incidents', {
    query: 'Adobe China', query_match: 'all', subcategories: ['Applications'], ...(scoped ? { states: ['Assigned'] } : {}),
  }, url => {
    if (url.searchParams.get('query') === 'Adobe AND China') return json([
      { ...incident, name: 'Search matched indexed fields', description: '' },
      { ...incident, id: id + 1, sub_category: { name: 'Other' } },
    ], { 'X-Total-Count': '2' });
    if (url.searchParams.getAll('state[]').includes('Assigned')) return json([
      incident, { ...incident, id: id + 1, description: 'Another location' },
    ], { 'X-Total-Count': '2' });
    return json([]);
  });
  expect(requests[0]?.url.searchParams.get('query')).toBe(scoped ? null : 'Adobe AND China');
  expect(data?.incidents).toEqual([expect.objectContaining({ id })]);
  expect(data?.pagination).toMatchObject({ total: 2, total_scope: 'upstream', matched_total: 1 });
  expect(data?.scan).toMatchObject({ client_filter_applied: true, candidates_scanned: 2, matches_in_page: 1 });
});

it.each([false, true])('preserves caller offsets through a bounded short directory tail (mixed headers=%s)', async mixed => {
  const wire: Responder = url => {
    const page = pageNumber(url);
    const ids = [[1, 2, 3], [4, 5, 6], [7]][page - 1] ?? [];
    const position = !mixed || page >= 3 ? { 'x-total-pages': '3', 'x-current-page': String(page) } : {};
    return json(ids.map(id => ({ id, name: `Entry ${id}` })), { 'x-total-count': '7', ...position });
  };
  let page: number | undefined = 1;
  for (const [i, expected] of [[1, 2], [3, 4], [5, 6], [7]].entries()) {
    const { data } = await call('swsd_list_categories', { page, per_page: 2 }, wire);
    expect(page).toBe(i + 1);
    expect((data?.categories as { id: number }[]).map(row => row.id)).toEqual(expected);
    const pagination = data?.pagination as { has_more: boolean; next_page?: number; total?: number };
    expect(pagination.has_more).toBe(i < 3);
    if (i === 3) expect(pagination.total).toBe(7);
    page = pagination.next_page;
  }
});

it('retains one GET for the short tail when the effective size and count prove its caller offset', async () => {
  const { data, requests } = await call('swsd_list_categories', { page: 4, per_page: 2 }, url =>
    json([{ id: 7, name: 'Last category' }], capturedPaging(url, 7)));
  expect(data).toMatchObject({ categories: [{ id: 7 }], pagination: { total: 7, has_more: false } });
  expect(requests.map(({ url }) => pageNumber(url))).toEqual([4]);
});

it.each([false, true])('rejects a repeated unpositioned group page before certifying a late or duplicate match (%s)', async early => {
  const unrelated = { ...liveTeam, id: 97, name: 'Other team' };
  const respond: Responder = url => json(pageNumber(url) === 3 ? [{ ...liveTeam, id: 32 }] : [early ? liveTeam : unrelated]);
  for (const [tool, args] of [
    ['swsd_list_groups', { query: 'Example team' }],
    ['swsd_ticket_stats', { group: 'Example team' }],
  ] as const) {
    const { result, requests } = await call(tool, args, respond);
    expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('inconsistent directory pagination') }] });
    expect(requests.map(({ url }) => [url.pathname, pageNumber(url)])).toEqual([['/groups.json', 1], ['/groups.json', 2]]);
  }
});

it.each([false, true])('checks absence and ambiguity through advancing group page three (%s)', async early => {
  const other = { ...liveTeam, id: 97, name: 'Other team' };
  const respond: Responder = url => {
    if (url.pathname === '/incidents.json') return json([], capturedPaging(url, 0));
    const pages = [[early ? liveTeam : other], [{ ...other, id: 98 }], [{ ...liveTeam, id: 32 }]];
    return json(pages[pageNumber(url) - 1] ?? []);
  };
  const search = await call('swsd_list_groups', { query: 'Example team' }, respond);
  expect(search.data?.pagination).toMatchObject({ total: early ? 2 : 1, has_more: false });
  expect(search.requests.map(({ url }) => pageNumber(url))).toEqual([1, 2, 3, 4]);
  const stats = await call('swsd_ticket_stats', { group: 'Example team' }, respond);
  const reads = stats.requests.filter(({ url }) => url.pathname === '/incidents.json');
  if (early) {
    expect(stats.result.content).toEqual([expect.objectContaining({ text: expect.stringContaining('ambiguous') })]);
    expect(reads).toHaveLength(0);
  } else {
    expect(stats.data?.totals).toMatchObject({ total: 0 });
    expect(reads.map(({ url }) => url.searchParams.get('assigned_to_group[]'))).toEqual(['32', '32']);
  }
});

it.each([
  ['swsd_ticket_stats', { group_name: 'Example team' }, /group_name.*group/],
  ['swsd_list_incidents', { gruop: 'Example team' }, /group.*assigned_to_group/],
  ['swsd_list_hardware_assets', { assigned_to_grop: queue }, /assigned_to_group/],
  ['swsd_list_tasks', { assignee_email: email, 'assigned-to-group[]': queue }, /assigned_to_group/],
  ['swsd_list_problems', { group_assigne_id: queue }, /group_assignee_id/],
  ['swsd_search_solutions', { group_name: 'Example team' }, /group_name/],
  ['swsd_list_catalog_items', { group_name: 'Example team' }, /group_name/],
] as const)('%s rejects reserved assignment aliases or their typos before any GET', async (tool, args, expected) => {
  const { result, requests } = await call(tool, args, () => json([]));
  expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringMatching(expected) }] });
  expect(requests).toEqual([]);
});

it.each(['rel="next"; type="application/json"', 'type="application/json"; rel="next"'])(
  'rejects a next link that contradicts the total (%s)', async parameters => {
    const { result, requests } = await call('swsd_list_problems', {}, () =>
      json([{ id: 1, name: 'Example problem' }], { 'x-total-count': '1', Link: `<?page=2>; ${parameters}` }));
    expect(result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('contradictory pagination') }] });
    expect(requests).toHaveLength(1);
  },
);

it.each([
  ['swsd_list_problems', 'problems'],
  ['swsd_list_catalog_items', 'items'],
  ['swsd_search_solutions', 'solutions'],
  ['swsd_list_incidents', 'incidents'],
] as const)('%s matches visible HTML when plain text has no match', async (tool, key) => {
  const args = { query: 'needle', ...(key === 'incidents' ? { assigned_to_group: queue } : {}) };
  const rows = [
    { ...incident, id: 1, name: 'Other', description_no_html: '', description: '<p>needle</p>' },
    { ...incident, id: 2, name: 'Other', description_no_html: 'Out of date', description: '<p>needle</p>' },
    { ...incident, id: 3, name: 'Other', description_no_html: '', description: '<p hidden>needle</p><script>needle</script>' },
    { ...incident, id: 4, name: 'Other', description_no_html: '', description: '' },
    ...[
      '<span style="display:none">needle</span>',
      '<div style="color:red; DISPLAY : NoNe ! important; display: block"><span>needle</span></div>',
      '<span style="display: none; display: inline">needle</span>',
      `<span style="--label: ';display:none;'; color:red">needle</span>`,
      '<span style="display: /* hide */ none; color:red">needle</span>',
      '<span style="display: none; display: invalid !important">needle</span>',
      '<span style="display: none !important; display: inline flex !important">needle</span>',
    ].map((description, i) => ({ ...incident, id: i + 5, name: 'Other', description_no_html: 'Visible text', description })),
  ];
  const { data, requests } = await call(tool, args, url => json(rows, capturedPaging(url, rows.length)));
  expect((data?.[key] as { id: number }[]).map(row => row.id)).toEqual([1, 2, 7, 8, 11]);
  expect(data?.pagination).toMatchObject(key === 'solutions' ? { total: 5 } : { matched_total: 5 });
  expect(requests).toHaveLength(1);
});

const sparsePredicates = [
  { tool: 'swsd_list_incidents', search: true, update: false },
  { tool: 'swsd_list_incidents', search: false, update: true },
  { tool: 'swsd_list_incidents', search: true, update: true },
  { tool: 'swsd_my_queue', search: false, update: true },
  { tool: 'swsd_sla_risk', search: false, update: true },
  { tool: 'swsd_list_my_incidents', search: true, update: true },
];

it.each(sparsePredicates.flatMap(reader => ['match', 'nonmatch', '404', 'wrong ID', 'omitted'].map(detail => ({ ...reader, detail }))))(
  '$tool verifies sparse search=$search update=$update with $detail detail', async ({ tool, search, update, detail }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-06T00:00:00Z'));
    const cutoff = '2026-11-03T12:00:00Z';
    const args = { assigned_to_group: queue, ...(search ? { query: 'needle' } : {}), ...(update ? { updated_from: cutoff } : {}) };
    const { description, updated_at, ...listed } = liveIncident;
    const { result, data, requests } = await call(tool, args, url => {
      if (url.pathname === '/incidents.json') return json([listed], capturedPaging(url, 1));
      if (url.pathname !== path) return liveParty(url);
      if (detail === '404') return json({}, undefined, 404);
      if (detail === 'omitted') return json({ id: String(id) });
      return json({ incident: {
        id: String(detail === 'wrong ID' ? id + 1 : id),
        description: detail === 'nonmatch' ? description : '<p>needle</p>',
        updated_at: detail === 'nonmatch' ? '2026-11-03T11:59:59Z' : updated_at,
      } });
    });
    const incomplete = detail !== 'match' && detail !== 'nonmatch';
    expect(result.isError).toBeUndefined();
    expect(requests.filter(({ url }) => url.pathname.startsWith('/incidents')).map(({ url }) => url.pathname))
      .toEqual(['/incidents.json', path]);
    expect(requests.find(({ url }) => url.pathname === '/incidents.json')?.url.searchParams.get('query')).toBeNull();
    expect(requests.find(({ url }) => url.pathname === path)?.url.searchParams.get('layout')).toBe('long');
    expect(data?.pagination).toMatchObject({ total: 1, matched_total: incomplete ? null : detail === 'match' ? 1 : 0 });
    expect(data?.incidents).toEqual(detail === 'match' ? [expect.objectContaining({ id, ...(update ? { updated_at } : {}) })] : []);
    if (tool === 'swsd_sla_risk') expect(data?.scan).toMatchObject({ incomplete, truncated: incomplete });
    else if (incomplete) expect(result._meta).toMatchObject({ 'swsd/incomplete': true });
    else expect(result._meta?.['swsd/incomplete']).toBeUndefined();
  },
);

it.each([
  { due: 'bad-date', violations: [], risk: undefined },
  { due: null, violations: [{}], risk: undefined },
  { due: null, violations: [{ name: 'Response' }], risk: 'breached', projected: [{ name: 'Response' }] },
  { due: null, violations: [{ id: '1000', sla_id: 10, sla_type: 'not_commented', resolved: false }], risk: 'breached',
    projected: [{ violation_type: 'not_commented' }] },
  { due: null, violations: [{ sla_type: 'not_commented' }], risk: 'breached', projected: [{ violation_type: 'not_commented' }] },
  { due: null, violations: [{ id: 1000 }], risk: 'breached', projected: [{}] },
  { due: null, violations: [{ id: 'invalid', sla_id: 10, resolved: false }], risk: undefined },
  { due: '2026-11-03T00:00:00Z', violations: {}, risk: 'breached' },
  { due: null, violations: [], risk: 'no_due_date' },
])('uses the same SLA evidence in stats, risk and queue (%j)', async ({ due, violations, risk, projected }) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-05T00:00:00Z'));
  const row = { ...incident, due_at: due, sla_violations: violations };
  const respond: Responder = url => json([row], capturedPaging(url, 1));
  const ranked = await call('swsd_sla_risk', { assigned_to_group: queue }, respond);
  const work = await call('swsd_my_queue', { assigned_to_group: queue }, respond);
  const stats = await callCoverage(statsWindow, respond);
  expect(stats.data?.totals).toMatchObject({ breached: risk === 'breached' ? 1 : risk ? 0 : null });
  expect(ranked.data?.scan).toMatchObject({ incomplete: !risk, truncated: !risk });
  expect(ranked.data?.pagination).toMatchObject({ matched_total: risk === 'breached' ? 1 : risk ? 0 : null });
  expect(ranked.data?.counts).toEqual(risk === 'breached' ? { breached: 1 } : {});
  expect(work.data?.pagination).toMatchObject({ matched_total: risk ? 1 : null });
  expect(work.data?.incidents).toEqual(risk ? [expect.objectContaining({ risk })] : []);
  if (projected) {
    expect(ranked.data?.incidents).toEqual([expect.objectContaining({ sla_violations: projected })]);
    const record = await call('swsd_get_incident', { id }, () => json(row));
    expect(record.data?.incident).toMatchObject({ sla_violations: projected });
    const legacy = await call('swsd_ticket_stats', statsWindow, respond);
    expect(legacy.data?.totals).toMatchObject({ total: 1, breached: 1 });
  }
  if (!risk) {
    expect(work.result._meta).toMatchObject({ 'swsd/incomplete': true });
    expect(ranked.result.content).toEqual([expect.objectContaining({ text: expect.stringContaining('SLA risk could not be verified') })]);
    const inclusive = await call('swsd_sla_risk', { include_no_due_date: true }, respond);
    expect(inclusive.data?.pagination).toMatchObject({ matched_total: null, total: 1 });
  }
});

it.each([null, '', { name: ' ' }, undefined].flatMap(category => [false, true].map(reverse => ({ category, reverse }))))(
  'reconciles a named category with $category in either stream order ($reverse)', async ({ category, reverse }) => {
    const respond: Responder = url => json([{
      ...incident, category: url.searchParams.has('created_from') === reverse ? category : { name: 'Network' },
    }], capturedPaging(url, 1));
    const { data, result, followUp } = await call('swsd_ticket_stats', statsWindow, respond, undefined, undefined,
      { ...statsWindow, result_format: 'coverage' });
    const conflict = category !== undefined;
    const breakdown = [{ category: conflict ? 'Unknown' : 'Network', count: 1 }];
    expect(data).toMatchObject({ totals: { total: 1 }, by_category: breakdown });
    if (conflict) expect(result.content).toMatchObject([{ text: expect.stringContaining('conflicting category projections (1)') }]);
    expect(followUp?.structuredContent).toMatchObject({
      totals: { total: 1 }, scanned: { by_category: breakdown, conflicting_projections: Number(conflict) },
      scan: { truncated: false },
    });
  },
);

it.each([false, true])('qualifies the assignee breakdown while preserving ticket and unassigned totals in either stream order (%s)', async reverse => {
  const respond: Responder = url => {
    const stableAssignee = { id: 10, email: 'agent-a@example.test' };
    const changedAssignee = { id: 11, email: 'agent-b@example.test' };
    const rows = [
      { ...incident, assignee: stableAssignee },
      { ...incident, id: id + 1, assignee: url.searchParams.has('created_from') === reverse ? stableAssignee : changedAssignee },
    ];
    return json(rows, capturedPaging(url, rows.length));
  };
  const { data, result, followUp } = await call('swsd_ticket_stats', statsWindow, respond, undefined, undefined,
    { ...statsWindow, result_format: 'coverage' });
  expect(data).toMatchObject({ totals: { total: 2, unassigned: 0 }, by_assignee: [{ email: 'agent-a@example.test', count: 1 }] });
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringContaining('assignee breakdown is incomplete for 1 tickets') })]);
  expect(result._meta).toMatchObject({ 'swsd/ticketStatsMetricEvidence': { by_assignee: 'lower_bound' } });
  expect(followUp?.structuredContent).toMatchObject({ totals: { total: 2, unassigned: 0 }, scanned: { conflicting_projections: 1, missing_assignee: 0 } });
});

it.each([
  ['swsd_list_incidents', 'incidents'],
  ['swsd_list_problems', 'problems'],
  ['swsd_search_solutions', 'solutions'],
  ['swsd_list_changes', 'changes'],
] as const)('%s projects only display numbers accepted by the resolver', async (tool, key) => {
  const malformed = { ...incident, id: 180000001, number: '1e2' };
  const valid = { ...incident, id: 180000002, number: '100' };
  const { data } = await call(tool, {}, url => json([malformed, valid], capturedPaging(url, 2)));
  const rows = data?.[key] as { number?: number; id: number }[];
  expect(rows.map(({ id, number }) => [id, number])).toEqual([[malformed.id, undefined], [valid.id, 100]]);
  if (key !== 'incidents') return;
  const respond: Responder = url => url.pathname === '/incidents.json'
    ? json([valid], capturedPaging(url, 1))
    : json(url.pathname === '/incidents/180000001.json' ? malformed : valid);
  const byId = await call('swsd_get_incident', { id: rows[0]!.id }, respond);
  const byNumber = await call('swsd_get_incident', { id: rows[1]!.number }, respond);
  expect(byId.data?.incident).toMatchObject({ id: malformed.id });
  expect(byNumber.data?.incident).toMatchObject({ id: valid.id, number: 100 });
});

it.each([
  { current: [51, 52], confirm_attachment_ids: [51] },
  { current: [52], confirm_attachment_ids: [51] },
  { current: [], confirm_attachment_ids: [51] },
  { current: [51], confirm_attachment_ids: undefined },
  { current: [51, 52], confirm_attachment_ids: [51, 51] },
])('R9 #1 binds cleanup to the previewed set (current=$current; confirmed=$confirm_attachment_ids)', async ({ current, confirm_attachment_ids }) => {
  let preview = true;
  const args = { id, delete_attachments: true };
  const { data, followUp, requests } = await call('swsd_delete_incident', args, (_url, init) => {
    if (init?.method === 'DELETE') return json({ deleted_ids: [id] });
    const attachments = preview ? [liveAttachments[0]] : liveAttachments.filter(file => current.some(id => file.id === id));
    preview = false;
    return json({ ...incident, attachments });
  }, undefined, undefined, { ...args, confirm: true, confirm_id: id, ...(confirm_attachment_ids && { confirm_attachment_ids }) });
  expect(data).toMatchObject({ attachment_ids: [51], attachment_count: 1, confirmation_required: true });
  expect(followUp?.structuredContent).toMatchObject({
    attachment_ids: current, attachment_count: current.length, confirmation_required: true,
  });
  expect(requests.map(request => request.method)).toEqual(['GET', 'GET']);
});

it('R9 #2 rejects an attachment receipt for a different ID and retains the incident', async () => {
  const response: Responder = (url, init) => init?.method === 'DELETE'
    ? json(url.pathname === path ? { deleted_ids: [] } : { id: 52 })
    : json({ incident: { ...incident, attachments: [liveAttachments[0]] } });
  const attachment = await call('swsd_delete_attachment',
    { object_type: 'incidents', id, attachment_id: 51, confirm: true, confirm_id: 51 }, response);
  expect(attachment.result.isError).toBe(true);
  expect(attachment.data?.deleted).toBeUndefined();
  const bulk = await call('swsd_delete_incident',
    { id, delete_attachments: true, confirm: true, confirm_id: id, confirm_attachment_ids: [51] }, response);
  expect(bulk.result.isError).toBe(true);
  expect(bulk.data).toMatchObject({ deleted: false, attachment_results: [{ id: 51, deleted: false }] });
  expect(bulk.requests.filter(request => request.method === 'DELETE').map(({ url }) => url.pathname)).toEqual(['/attachments/51.json']);
});

it.each([{ ids: [], success: false }, { ids: [180000008], success: false }, { ids: ['180000007'], success: true }])(
  'R9 #2 checks incident receipt $ids', async ({ ids, success }) => {
    const { data, result } = await call('swsd_delete_incident', { id, confirm: true, confirm_id: id, delete_attachments: true,
      confirm_attachment_ids: [51] }, (url, init) => init?.method === 'DELETE'
      ? json(url.pathname === path ? { deleted_ids: ids } : { id: '51' })
      : json({ ...incident, attachments: [liveAttachments[0]] }));
    expect(Boolean(result.isError)).toBe(!success);
    expect(data).toMatchObject({ deleted: success, attachment_results: [{ id: 51, deleted: true }] });
  },
);

it.each([
  { tool: 'swsd_update_incident', key: 'incident', args: { id, name: 'New' } },
  { tool: 'swsd_update_problem', key: 'problem', args: { id, name: 'New' } },
  { tool: 'swsd_update_change', key: 'change', args: { id, name: 'New' } },
  { tool: 'swsd_update_release', key: 'release', args: { id, name: 'New' } },
  { tool: 'swsd_update_comment', key: 'comment', args: { incident_id: id, comment_id: 42, body: 'New' } },
  { tool: 'swsd_update_task', key: 'task', args: { incident_id: id, task_id: 42, name: 'New', is_complete: true } },
])('R9 #3 $tool distinguishes a readable no-op from unavailable evidence', async ({ tool, key, args }) => {
  const target = ['comment', 'task'].includes(key) ? 42 : id;
  const run = (stored: Record<string, unknown>, status = 200) => call(tool, args, (_url, init) => {
    if (init?.method === 'PUT') return json('ok');
    const raw = { id: target, ...stored };
    return json(key === 'comment' ? [{ comment: raw }] : { [key]: raw }, undefined, status);
  });
  const unchanged = await run(key === 'comment' ? { body: 'Old' } : { name: 'Old', completed_at: null });
  expect(unchanged.result.isError).toBe(true);
  expect(unchanged.data).toMatchObject({ id: target, acknowledged: true, verified: false });
  expect(unchanged.result.content[0]).toMatchObject({ text: expect.stringContaining(String(target)) });
  expect(unchanged.result.content).toMatchObject([{ text: expect.stringContaining('did not match') }]);
  expect(unchanged.data?.changed_fields).toBeUndefined();
  for (const unverified of [await run({}), await run({}, 503)]) {
    expect(unverified.result.isError).toBeUndefined();
    expect(unverified.data).toMatchObject({ acknowledged: true, verified: false, warning: expect.stringContaining('before repeating') });
    expect(unverified.data?.changed_fields).toBeUndefined();
    expect(unverified.requests.filter(request => request.method === 'PUT')).toHaveLength(1);
  }
});

it.each([true, false])('R9 #4 completion acknowledges a failed read-back (completed=%s)', async completed => {
  let stored: boolean | undefined;
  const { result, data, requests } = await call('swsd_update_task_state', { incident_id: id, task_id: 42, completed },
    (_url, init) => {
      if (init?.method === 'PUT') {
        stored = JSON.parse(String(init.body)).task.is_complete;
        return json('ok');
      }
      return json({}, undefined, 503);
    });
  expect(stored).toBe(completed);
  expect(result.isError).toBeUndefined();
  expect(data).toMatchObject({ acknowledged: true, verified: false, incident_id: id, task_id: 42,
    warning: expect.stringContaining('before repeating') });
  expect(requests.map(request => request.method)).toEqual(['PUT', 'GET', 'GET']);
});

it.each(['unavailable', 'matching response', 'wrapped collection', 'bare collection'])('R9 #4/#14 verifies or acknowledges time writes via %s', async via => {
  const args = { object_type: 'changes', id, time_track_id: 42, minutes_parsed: 30 };
  let minutes = 15;
  const { data, result, requests } = await call('swsd_update_time_track', args, (url, init) => {
    if (init?.method === 'PUT') {
      minutes = JSON.parse(String(init.body)).time_track.minutes_parsed;
      return via === 'matching response' ? json({ time_track: { id: '42', name: 'Existing', minutes: String(minutes) } })
        : new Response(null, { status: 204 });
    }
    if (via === 'unavailable' || url.pathname.endsWith('/42.json')) return json({}, undefined, 503);
    const item = { id: 42, name: 'Existing', minutes: String(minutes) };
    return json(via === 'wrapped collection' ? [{ time_track: item }] : [item], capturedPaging(url, 1));
  });
  expect(minutes).toBe(30);
  expect(result.isError).toBeUndefined();
  expect(requests.map(request => request.method)).toEqual(via === 'matching response' ? ['PUT'] : ['PUT', 'GET', 'GET']);
  if (via === 'unavailable') expect(data).toMatchObject({ acknowledged: true, verified: false, time_track_id: 42, id,
    warning: expect.stringContaining('before repeating') });
  else expect(data).toMatchObject({ time_track: { id: 42, minutes: 30, minutes_parsed: 30 } });
});

it('R9 #5 preserves positive continuation, effective size and total on both incident task pages', async () => {
  const args = { incident_id: id, per_page: 25 };
  const { data, followUp } = await call('swsd_list_incident_tasks', args, url => {
    const effective = new URL(url);
    effective.searchParams.set('per_page', '2');
    return json(pageNumber(url) === 1 ? [liveTask, { ...liveTask, id: 43 }] : [{ ...liveTask, id: 44 }],
      capturedPaging(effective, 3));
  }, undefined, undefined, { ...args, page: 2 });
  expect(data?.pagination).toMatchObject({ per_page: 2, total: 3, has_more: true, next_page: 2 });
  expect(followUp?.structuredContent).toMatchObject({ tasks: [{ id: 44 }], pagination: { per_page: 2, total: 3, has_more: false } });
  const contradiction = await call('swsd_list_incident_tasks', args, () =>
    json([liveTask], { 'x-total-count': '0', 'x-total-pages': '1' }));
  expect(contradiction.result.isError).toBe(true);
});

it('R9 #6 yields each group exactly once through a short first page and three full pages', async () => {
  let next: number | undefined = 1;
  const found: number[] = [];
  for (let calls = 0; next !== undefined && calls < 6; calls++) {
    const { data, result } = await call('swsd_list_groups', { per_page: 2, page: next }, url => {
      const rows = [[1], [2, 3], [4, 5], [6, 7]][pageNumber(url) - 1] ?? [];
      return json(rows.map(id => ({ id, name: 'Group ' + id })), capturedPaging(url, 7, '/setup/groups.json'));
    });
    expect(result.isError).toBeUndefined();
    found.push(...(data?.groups as { id: number }[]).map(row => row.id));
    next = PaginationOutput.parse(data?.pagination).next_page;
  }
  expect(next).toBeUndefined();
  expect(found).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

it('R9 #7 rechecks a text match when detail supplies the missing date but replaces the description', async () => {
  const { data, requests } = await call('swsd_list_incidents', { query: 'needle', updated_from: '2026-11-03T00:00:00Z' }, url =>
    url.pathname === path ? json({ incident: { ...incident, name: 'After', description: 'Cleared' } })
      : json([{ ...incident, name: 'Before', description: 'needle', updated_at: undefined }], capturedPaging(url, 1)));
  expect(requests.map(({ url }) => url.pathname)).toEqual(['/incidents.json', path]);
  expect(data).toMatchObject({ incidents: [], pagination: { matched_total: 0 } });
});

it.each(['swsd_my_queue', 'swsd_sla_risk'])('R9 #7 %s computes current risk and qualifies conflicting scope', async tool => {
  const args = { assigned_to_group: queue, updated_from: '2026-11-03T00:00:00Z' };
  const run = (group: number) => call(tool, args, url => url.pathname === path
    ? json({ incident: { ...incident, name: 'After', group_assignee: { id: group },
      due_at: '2026-12-16T15:00:00Z', sla_violations: [{ violation_type: 'not_commented' }] } })
    : json([{ ...incident, name: 'Before', updated_at: undefined, due_at: null, sla_violations: [] }], capturedPaging(url, 1)));
  const matches = await run(queue);
  expect(matches.data).toMatchObject({ incidents: [{ id, name: 'After', risk: 'breached', due_at: '2026-12-16T15:00:00Z' }],
    pagination: { matched_total: 1 } });
  if (tool === 'swsd_sla_risk') expect(matches.data?.scan).toMatchObject({ incomplete: false, truncated: false });
  const moved = await run(queue + 1);
  if (tool === 'swsd_sla_risk') expect(moved.data?.scan).toMatchObject({ incomplete: true, truncated: true });
  else expect(moved.result._meta).toMatchObject({ 'swsd/incomplete': true });
  expect(moved.data).toMatchObject({ incidents: [], pagination: { matched_total: null } });
});

it.each([
  { filter: { unassigned: true }, key: 'assignee', matches: null, rejects: { id: 8, email }, empty: { id: 8 } },
  { filter: { subcategories: ['Access'] }, key: 'sub_category', matches: { name: 'Access' }, rejects: { name: 'Network' }, empty: null },
  { filter: { origins: ['Portal'] }, key: 'origin', matches: 'Portal', rejects: 'Email', empty: '' },
  { filter: { custom_field: { name: 'Office', value: 'North' } }, key: 'custom_fields_values',
    matches: [{ name: 'Office', value: 'North' }], rejects: [{ name: 'Office', value: 'South' }], empty: [] },
])('R9 #8 verifies omitted $key once and respects nonmatching and empty values', async ({ filter, key, matches, rejects, empty }) => {
  const row = { id, name: 'Example incident', state: 'Assigned' };
  const run = (value: unknown, detail: boolean, error = false) => call('swsd_list_incidents', filter, url => url.pathname === path
    ? json({ incident: { ...row, [key]: value } }, undefined, error ? 503 : 200)
    : json([detail ? row : { ...row, [key]: value }], capturedPaging(url, 1)));
  const matching = await run(matches, true);
  expect(matching.data?.pagination).toMatchObject({ matched_total: 1 });
  expect(matching.requests.map(({ url }) => url.pathname)).toEqual(['/incidents.json', path]);
  for (const value of [rejects, empty]) {
    const rejected = await run(value, false);
    expect(rejected.data?.pagination).toMatchObject({ matched_total: 0 });
    expect(rejected.requests).toHaveLength(1);
  }
  expect((await run(matches, true, true)).data?.pagination).toMatchObject({ matched_total: null });
});

it('R9 #9 verifies task membership on both preview and confirm when detail is unsupported', async () => {
  const args = { incident_id: id, task_id: 42 };
  const { data, followUp, requests } = await call('swsd_delete_task', args, (url, init) => {
    if (init?.method === 'DELETE') return json({ messages: { message: 'Deleted task' } });
    return url.pathname === writeTaskCollection ? liveTaskPage([liveTask]) : json({}, undefined, 404);
  }, undefined, undefined, { ...args, confirm: true, confirm_id: 42 });
  expect(data?.would_delete).toMatchObject({ id: 42 });
  expect(followUp?.structuredContent?.deleted).toBe(true);
  expect(requests.map(request => request.method)).toEqual(['GET', 'GET', 'GET', 'GET', 'DELETE']);
});

it.each([true, false])('R9 #9 sends no DELETE when membership is absent (exhausted=%s)', async exhausted => {
  const args = { incident_id: id, task_id: 42, confirm: true, confirm_id: 42 };
  const { result, requests } = await call('swsd_delete_task', args, url => {
    if (url.pathname === writeTaskPath) return json({}, undefined, 405);
    if (exhausted) return liveTaskPage([]);
    const effective = new URL(url);
    effective.searchParams.set('per_page', '1');
    return json([{ id: pageNumber(url), name: 'Another task' }], capturedPaging(effective, 21));
  });
  expect(result.isError).toBe(true);
  expect(result.content).toMatchObject([{ text: expect.stringContaining(exhausted ? 'not found on incident' : 'within the list page limit') }]);
  expect(requests.every(request => request.method === 'GET')).toBe(true);
  expect(requests).toHaveLength(exhausted ? 2 : 21);
});

it('R9 #10 distinguishes an invalid completion timestamp from a trimmed legacy completed state', async () => {
  const missing = { id: 42, name: 'Task', completed_at: '' };
  const state = { id: 43, name: 'Task', state: ' completed ' };
  const { data } = await call('swsd_list_incident_tasks', { incident_id: id, include_completed_at: true },
    () => liveTaskPage([missing, state]));
  expect(data?.tasks).toMatchObject([{ id: 42, completed: false }, { id: 43, completed: true }]);
  expect(data?.tasks).not.toContainEqual(expect.objectContaining({ completed_at: '' }));
  const completion = await call('swsd_update_task_state', { incident_id: id, task_id: 42, completed: true },
    (_url, init) => init?.method === 'PUT' ? json('ok') : liveTaskDetail(missing));
  expect(completion.data).toMatchObject({ acknowledged: true, verified: false });
  const legacy = await call('swsd_list_tasks', { assignee_email: liveEmail, states: ['Completed'] }, url =>
    liveParty(url) ?? (url.pathname === '/tasks.json' ? json([{ ...state, assignee: livePersonalGroup }], capturedPaging(url, 1)) : undefined));
  expect(legacy.data?.tasks).toMatchObject([{ id: 43, completed: true }]);
});

it.each(['problems', 'changes', 'releases'].flatMap(record_type => [
  { due: '2026-12-16T15:00:00Z', stored: '2026-12-16T22:00:00.000-05:00', mismatch: false },
  { due: '2026-12-16', stored: '2026-12-17T03:00:00.000-05:00', mismatch: true },
  { due: '2026-12-16T15:00:00.548Z', stored: '2026-12-16T10:00:00.000-05:00', mismatch: false },
  { due: '2026-12-16', stored: '2026-12-16T12:00:00.000-05:00', mismatch: false },
  { due: '2026-12-16T15:00:00Z', stored: undefined, mismatch: false },
].map(test => ({ record_type, ...test }))))('R9 #11 verifies $record_type due date $due against $stored', async ({ record_type, due, stored, mismatch }) => {
  const create = { record_type, record_id: id, name: 'Task', due_at: due };
  const { data, result, requests } = await call('swsd_create_record_task', create, (url, init) => {
    if (init?.method === 'POST') return json({ id: 42, name: 'Task', state: 'New', due_at: due });
    return stored ? json([{ task: { id: 42, name: 'Task', due_at: stored } }], capturedPaging(url, 1)) : json({}, undefined, 503);
  });
  expect(Boolean(result.isError)).toBe(mismatch);
  expect(requests.map(request => request.method)).toEqual(['POST', 'GET']);
  expect(JSON.parse(String(requests[0]?.body))).toMatchObject({ task: { due_at: due } });
  if (!stored) {
    expect(data).toMatchObject({ acknowledged: true, verified: false, task_id: 42, record_id: id, task: { id: 42, due_at: due },
      warnings: [expect.stringContaining(`unverified: ${due}`)] });
  } else if (mismatch) {
    expect(data).toMatchObject({ created: true, id: 42, task_id: 42, mismatched_fields: ['due_at'] });
  } else {
    expect(data?.task).toMatchObject({ id: 42, due_at: stored });
    expect(data?.warnings).toEqual(due.includes('T') ? [expect.stringContaining(stored)] : undefined);
    if (due.includes('T')) expect(data?.warnings).toEqual([expect.stringContaining(due)]);
  }
});

it.each(['Current', 'Old', undefined])('R9 #12 discards the wrong warranty response and checks the requested warranty (%s)', async service => {
  const { data, result, requests } = await call('swsd_update_hardware_warranty', { hardware_id: id, warranty_id: 42, service: 'Current' },
    (url, init) => init?.method === 'PUT' ? json({ warranty: { id: 43, service: 'Other' } })
      : service ? json([{ warranty: { id: 42, service } }], capturedPaging(url, 1)) : json({}, undefined, 503));
  expect(requests.map(request => request.method)).toEqual(['PUT', 'GET']);
  expect(Boolean(result.isError)).toBe(service === 'Old');
  if (service === 'Current') expect(data?.warranty).toMatchObject({ id: 42, service });
  if (service === undefined) expect(data).toMatchObject({ acknowledged: true, verified: false, warranty_id: 42, hardware_id: id });
});

it.each([
  ['on  HOLD', 'On_Hold'], ['known_issue', 'Known_Issue'], [' oPeN ', 'Open'], ['closed', 'Closed'],
])('R10 normalizes problem state %s and verifies %s by detail', async (state, expected) => {
  const { data, result, requests } = await call('swsd_update_problem', { id, state }, (_url, init) =>
    init?.method === 'PUT' ? json('ok') : json({ problem: { id, name: 'Example problem', state: expected } }));
  expect(result.isError).toBeUndefined();
  expect(data?.problem).toMatchObject({ id, state: expected });
  expect(requests.map(request => request.method)).toEqual(['PUT', 'GET']);
  expect(JSON.parse(String(requests[0]?.body))).toEqual({ problem: { state: expected } });
});

it('R10 normalizes initial problem state and detects a write response that only echoes the requested state', async () => {
  const created = { id, number: 304, name: 'Example problem', state: 'Known_Issue' };
  const run = (state: string) => call('swsd_create_problem', { name: created.name, state: 'Known Issue' }, (_url, init) =>
    init?.method === 'POST' ? json(created) : json({ ...created, state }));
  const good = await run('Known_Issue');
  expect(JSON.parse(String(good.requests[0]?.body))).toEqual({ problem: { name: created.name, state: 'Known_Issue' } });
  expect(good.data?.problem).toMatchObject(created);
  const bad = await run('Open');
  expect(bad.result.isError).toBe(true);
  expect(bad.result.content[0]).toMatchObject({ text: expect.stringContaining('stored state did not match') });
  expect(bad.data).toMatchObject({ id, number: 304, problem_id: id, created: true, mismatched_fields: ['state'] });
});

it('R10 matches and excludes problem states using swapped display and wire forms', async () => {
  const { data } = await call('swsd_list_problems', { state: ['on hold', 'Known_Issue'], state_is_not: ['KNOWN issue'] }, url =>
    json([{ id: 1, name: 'Paused', state: 'On_Hold' }, { id: 2, name: 'Known', state: 'Known Issue' }], capturedPaging(url, 2)));
  expect(data?.problems).toMatchObject([{ id: 1, state: 'On_Hold' }]);
});

it.each([
  { tool: 'swsd_add_hardware_warranty', args: { hardware_id: id, service: 'Warranty' }, key: 'warranty', field: 'end_date', request: '2028-01-01', stored: '2028-01-01T00:00:00.000-05:00' },
  { tool: 'swsd_update_hardware_warranty', args: { hardware_id: id, warranty_id: id }, key: 'warranty', field: 'end_date', request: '2028-01-01T12:00:00-05:00', stored: '2028-01-01T12:00:00.000-05:00' },
  { tool: 'swsd_create_contract', args: { name: 'Contract', manufacturer_name: 'Manufacturer' }, key: 'contract', field: 'start_date', request: '2028-01-01', stored: '2028-01-01T23:00:00.000-05:00' },
  { tool: 'swsd_update_contract', args: { id }, key: 'contract', field: 'end_date', request: '2028-01-01', stored: '2028-01-01T00:00:00.000+10:00' },
  { tool: 'swsd_create_purchase_order', args: { name: 'Order', vendor_name: 'Vendor', buyer_email: email }, key: 'purchase_order', field: 'order_date', request: '2028-01-01', stored: '2028-01-01T00:00:00.000-05:00' },
  { tool: 'swsd_update_purchase_order', args: { id }, key: 'purchase_order', field: 'due_date', request: '2028-01-01', stored: '2028-01-01T00:00:00.000-05:00' },
  { tool: 'swsd_create_change', args: { name: 'Change' }, key: 'change', field: 'planned_start_at', request: '2028-01-01', stored: '2028-01-01T00:00:00.000-05:00' },
  { tool: 'swsd_update_release', args: { id }, key: 'release', field: 'planned_end_at', request: '2028-01-01T12:00:00-05:00', stored: '2028-01-01T17:00:00.000Z' },
])('R10 verifies $field on $tool from the stored date representation', async ({ tool, args, key, field, request, stored }) => {
  const row = { id, name: 'Example', [field]: stored };
  const { result, data } = await call(tool, { ...args, [field]: request }, () => json({ [key]: row }));
  expect(result.isError).toBeUndefined();
  expect(data?.[key]).toMatchObject(row);
});

it('R10 warns when a warranty date changes calendar day despite being on the requested UTC date', async () => {
  const warranty = { id: 42, end_date: '2027-12-31T21:00:00.000-05:00' };
  const { result } = await call('swsd_update_hardware_warranty', { hardware_id: id, warranty_id: 42, end_date: '2028-01-01' },
    (url, init) => init?.method === 'PUT' ? json(warranty) : json([warranty], capturedPaging(url, 1)));
  expect(result.isError).toBe(true);
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('stored end_date did not match') });
});

const requestedStart = '2026-12-10T04:38:30.548Z';
const requestedEnd = '2026-12-11T04:38:30.549Z';
const storedStart = '2026-12-09T23:38:30.000-05:00';
const storedEnd = '2026-12-10T23:38:30.000-05:00';

it('R12 accepts both whole-second timestamps in the captured change creation response', async () => {
  const requested = { planned_start_at: requestedStart, planned_end_at: requestedEnd };
  const stored = { planned_start_at: storedStart, planned_end_at: storedEnd };
  const change = { id, number: 304, name: 'Change', ...stored };
  const { data, requests, result } = await call('swsd_create_change', { name: change.name, ...requested },
    () => json(change, undefined, 201));
  expect(requests.map(request => request.method)).toEqual(['POST']);
  expect(JSON.parse(String(requests[0]?.body))).toEqual({ change: { name: change.name, ...requested } });
  expect(result.isError).toBeUndefined();
  expect(data).toMatchObject({ change, warnings: [expect.stringContaining(storedStart), expect.stringContaining(storedEnd)] });
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('Created change ' + id) });
});

it.each([
  { tool: 'swsd_update_change', args: { id }, key: 'change', field: 'planned_start_at' },
  { tool: 'swsd_create_release', args: { name: 'Release' }, key: 'release', field: 'planned_start_at' },
  { tool: 'swsd_update_release', args: { id }, key: 'release', field: 'planned_end_at' },
  { tool: 'swsd_add_hardware_warranty', args: { hardware_id: id, service: 'Warranty' }, key: 'warranty', field: 'end_date' },
  { tool: 'swsd_update_hardware_warranty', args: { hardware_id: id, warranty_id: id }, key: 'warranty', field: 'end_date' },
  { tool: 'swsd_create_contract', args: { name: 'Contract', manufacturer_name: 'Manufacturer' }, key: 'contract', field: 'start_date' },
  { tool: 'swsd_update_contract', args: { id }, key: 'contract', field: 'end_date' },
  { tool: 'swsd_create_incident', args: { name: 'Incident' }, key: 'incident', field: 'due_at' },
  { tool: 'swsd_update_incident', args: { id }, key: 'incident', field: 'due_at' },
  { tool: 'swsd_create_incident_task', args: { incident_id: id, name: 'Task' }, key: 'task', field: 'due_at' },
  { tool: 'swsd_update_task', args: { incident_id: id, task_id: id }, key: 'task', field: 'due_at' },
])('R12 accepts whole-second rounding for $tool $field', async ({ tool, args, key, field }) => {
  const rounded = '2026-12-09T23:38:31.000-05:00';
  const row = { id, number: 304, name: 'name' in args ? args.name : 'Example', [field]: rounded };
  const { result, data, requests } = await call(tool, { ...args, [field]: requestedStart }, (url, init) =>
    key === 'task' && init?.method === 'GET' ? json([row], capturedPaging(url, 1)) : json({ [key]: row }));
  expect(JSON.parse(String(requests[0]?.body))[key][field]).toBe(requestedStart);
  expect(requests.filter(request => request.method !== 'GET')).toHaveLength(1);
  expect(result.isError).toBeUndefined();
  expect(data?.[key]).toMatchObject({ id, [field]: rounded });
  expect(data?.warnings).toEqual([expect.stringContaining(rounded)]);
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining(rounded) });
});

it.each([
  { tool: 'swsd_create_purchase_order', args: { name: 'Order', vendor_name: 'Vendor', buyer_email: email }, field: 'order_date' },
  { tool: 'swsd_update_purchase_order', args: { id }, field: 'due_date' },
])('R12 $tool verifies the calendar date in a stored timestamp with milliseconds', async ({ tool, args, field }) => {
  const calendarDate = '2026-12-09';
  const row = { id, [field]: '2026-12-09T23:38:30.548-05:00' };
  const { result, data, requests } = await call(tool, { ...args, [field]: calendarDate }, () => json({ purchase_order: row }));
  expect(JSON.parse(String(requests[0]?.body)).purchase_order[field]).toBe(calendarDate);
  expect(result.isError).toBeUndefined();
  expect(data?.purchase_order).toMatchObject(row);
  expect(data?.warnings).toBeUndefined();
});

it.each(['create', 'update'])('R12 %s reports identity for a real mismatch alongside a normalized date', async action => {
  const tool = `swsd_${action}_change`;
  const dateFields = { planned_start_at: requestedStart, planned_end_at: requestedEnd };
  const saved = { id, planned_start_at: storedStart, planned_end_at: '2026-12-10T23:38:32.000-05:00' };
  const { result, data, requests } = await call(tool, {
    ...(action === 'create' ? { name: 'Change' } : { id }), ...dateFields,
  }, (_url, init) => init?.method === 'GET' ? json(saved) : json({ change: { id, number: '304' } }));
  expect(requests.map(request => request.method)).toEqual([action === 'create' ? 'POST' : 'PUT', 'GET']);
  expect(result.isError).toBe(true);
  expect(data).toMatchObject({ id, number: 304, acknowledged: true, verified: false, mismatched_fields: ['planned_end_at'],
    ...(action === 'create' && { created: true }) });
  expect(result.content[0]).toMatchObject({
    text: expect.stringContaining(`${action === 'create' ? 'SWSD created' : 'SWSD acknowledged the update to'} change ${id} (number 304)`),
  });
});

it('R12 time-track writes keep server-managed timestamps and name the entry when saved minutes differ', async () => {
  const timeTrack = { id: 42, name: 'Work log', minutes: '30', created_at: requestedStart, updated_at: storedEnd };
  const update = { object_type: 'changes', id, time_track_id: 42, minutes_parsed: 30 };
  const good = await call('swsd_update_time_track', update, () => json(timeTrack));
  expect(JSON.parse(String(good.requests[0]?.body))).toEqual({ time_track: { minutes_parsed: 30 } });
  expect(good.data?.time_track).toMatchObject({ id: 42, created_at: requestedStart, updated_at: storedEnd });
  const bad = await call('swsd_update_time_track', update, () => json({ ...timeTrack, minutes: '15' }));
  expect(bad.result.isError).toBe(true);
  expect(bad.data).toMatchObject({ id, time_track_id: 42, mismatched_fields: ['minutes_parsed'] });
  expect(bad.result.content[0]).toMatchObject({ text: expect.stringContaining('Time entry 42') });
});

it.each(['create', 'update'])('R10 %s vendor sends a named vendor type and verifies its stored name', async action => {
  const vendor = { id, name: 'Sample vendor', vendor_type: { id: 99, name: 'Vendor' } };
  const { result, data, requests } = await call(`swsd_${action}_vendor`,
    { name: vendor.name, vendor_type: 'Vendor', ...(action === 'update' && { id }) }, (_url, init) =>
      init?.method === 'GET' ? json(vendor) : json({ vendor: { id, name: vendor.name } }));
  expect(result.isError).toBeUndefined();
  expect(data?.vendor).toMatchObject(vendor);
  expect(requests.map(request => request.method)).toEqual([action === 'create' ? 'POST' : 'PUT', 'GET']);
  expect(JSON.parse(String(requests[0]?.body))).toEqual({ vendor: { name: vendor.name, vendor_type: { name: 'Vendor' } } });
});

it.each([
  { tool: 'swsd_create_vendor', args: { name: 'Vendor', vendor_type: 'Unknown' }, body: { reseller_type_id: ['Please select vendor type'] }, hint: 'Set vendor_type to an existing SWSD vendor type name' },
  { tool: 'swsd_create_user', args: { name: 'User', email }, body: { errors: { email: ['Access to the Service Desk is restricted to emails from the approved domain'] } }, hint: 'Allowed Domains rule restricts user email domains. No user was created.' },
])('R10 gives a precise 422 hint for $tool', async ({ tool, args, body, hint }) => {
  const { result, requests } = await call(tool, args, () => json(body, undefined, 422));
  expect(result.isError).toBe(true);
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining(hint) });
  expect(requests.map(request => request.method)).toEqual(['POST']);
});

it.each([
  { tool: 'swsd_create_hardware_asset', fields: {}, missing: 'serial_number' },
  { tool: 'swsd_create_contract', fields: {}, missing: 'manufacturer_name' },
  { tool: 'swsd_create_purchase_order', fields: {}, missing: 'vendor_name and buyer_email' },
  { tool: 'swsd_create_purchase_order', fields: { buyer_email: email }, missing: 'vendor_name' },
  { tool: 'swsd_create_purchase_order', fields: { vendor_name: 'Vendor' }, missing: 'buyer_email' },
  { tool: 'swsd_create_vendor', fields: {}, missing: 'vendor_type' },
])('checks $missing before posting $tool', async ({ tool, fields, missing }) => {
  const { requests, result } = await call(tool, { name: 'Example', ...fields }, () => json({}));
  expect(result.isError).toBe(true);
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining(`SWSD requires ${missing} to create`) });
  expect(requests).toEqual([]);
});

it.each([
  { tool: 'swsd_add_incident_comment', parent: { incident_id: id } },
  { tool: 'swsd_add_record_comment', parent: { record_type: 'changes', record_id: id } },
].flatMap(entry => [
  { alias: { private: true }, notify: false },
  { alias: { internal: 'true' }, notify: true },
  { alias: { private: 'false', is_private: true }, notify: true },
].map(inputs => ({ ...entry, ...inputs }))))('rejects comment privacy aliases through MCP on $tool ($alias)', async ({ tool, parent, alias, notify }) => {
  const { requests, result } = await call(tool, { ...parent, ...alias, notify, body: 'Example' }, () => json({}));
  expect(result.isError).toBe(true);
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('Unsupported comment privacy field') });
  expect(requests).toEqual([]);
});

it.each([
  { tool: 'swsd_add_record_comment', parent: { record_type: 'changes', record_id: id }, mode: 'dry-run', alias: { private_comment: true } },
  { tool: 'swsd_add_incident_comment', parent: { incident_id: id }, mode: undefined, alias: { isPrivateComment: true } },
  { tool: 'swsd_add_record_comment', parent: { record_type: 'problems', record_id: id }, mode: undefined, alias: { 'comment-visibility': 'internal' } },
  { tool: 'swsd_add_incident_comment', parent: { incident_id: id }, mode: 'dry-run', alias: { comment: { is_private: true } } },
] as const)('blocks $alias before posting or previewing a public comment with $tool', async ({ tool, parent, mode, alias }) => {
  const { result, data, requests } = await call(tool, { ...parent, body: 'Example', ...alias }, () => json({}), mode);
  expect(result.isError).toBe(true);
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('Unsupported comment privacy field') });
  expect(data?.request).toBeUndefined();
  expect(requests).toEqual([]);
});

it('ignores unrelated metadata when previewing a record comment', async () => {
  const { result, data, requests } = await call('swsd_add_record_comment', {
    record_type: 'changes', record_id: id, body: 'Example', metadata: { visibility: 'editor-only' }, internal_reference: 7,
  }, () => json({}), 'dry-run');
  expect(result.isError).toBeUndefined();
  expect(data?.request).toMatchObject({ body: { comment: { body: 'Example', is_private: false } } });
  expect(requests).toEqual([]);
});

it.each([
  { source: 'receipt' }, { source: 'parent list' },
])('reports both record-task field mismatches from the $source with the created ID', async ({ source }) => {
  const wrongTask = { id: 42, name: 'Different task', assignee: { email: 'other@example.com' } };
  const { requests, result, data } = await call('swsd_create_record_task', {
    record_type: 'changes', record_id: id, name: 'Requested task', assignee_email: email,
  }, (url, init) => {
    if (init?.method === 'POST') return json(source === 'receipt' ? wrongTask : { task: { id: 42 } });
    return source === 'receipt' ? json({}, undefined, 404) : json([{ task: wrongTask }], capturedPaging(url, 1));
  });
  expect(requests.map(({ method }) => method)).toEqual(['POST', 'GET']);
  expect(result.isError).toBe(true);
  expect(data).toMatchObject({ id: 42, task_id: 42, created: true, mismatched_fields: ['name', 'assignee'] });
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('SWSD created task 42') });
});

it('keeps incident task assignee verification strict when the stored due time shifts', async () => {
  const due_at = '2026-12-16T15:00:00Z';
  const { result, data } = await call('swsd_update_task', {
    incident_id: id, task_id: 42, name: 'Task', assignee_email: email, due_at,
  }, (_url, init) => init?.method === 'PUT' ? json('ok') : liveTaskPage([{
    ...liveTask, name: 'Task', assignee: { email: 'other@example.com' }, due_at: '2026-12-16T22:00:00.000-05:00',
  }]));
  expect(result.isError).toBe(true);
  expect(data).toMatchObject({ task_id: 42, mismatched_fields: ['assignee'] });
  expect(data?.changed_fields).toBeUndefined();
});

it.each([
  { stored: {}, storedAssignee: false, receiptMismatch: true },
  { stored: { due_at: '2026-12-16T22:00:00.000-05:00' }, storedAssignee: false, receiptMismatch: true },
  { stored: { assignee: { email } }, storedAssignee: true, receiptMismatch: false },
] as const)('reconciles the task receipt with sparse stored fields ($stored)', async ({ stored, storedAssignee, receiptMismatch }) => {
  const due_at = '2026-12-16T15:00:00Z';
  const { result, data, requests } = await call('swsd_create_record_task', {
    record_type: 'changes', record_id: id, name: 'Task', assignee_email: email, due_at,
  }, (url, init) => init?.method === 'POST' ? json({ id: 42, name: 'Task', assignee: { email: 'other@example.com' }, due_at })
    : json([{ task: { id: 42, name: 'Task', ...stored } }], capturedPaging(url, 1)));
  expect(requests.map(({ method }) => method)).toEqual(['POST', 'GET']);
  expect(Boolean(result.isError)).toBe(receiptMismatch);
  expect(data).toMatchObject({ task_id: 42, created: true, acknowledged: true, verified: false });
  if (storedAssignee) {
    expect(data).toMatchObject({ task: { assignee: { email }, due_at }, warning: expect.stringContaining('stored value is unverified') });
    expect(data?.mismatched_fields).toBeUndefined();
  } else {
    expect(data?.mismatched_fields).toEqual(['assignee']);
    expect(result.content[0]).toMatchObject({ text: expect.stringMatching(/receipt.*assignee.*stored.*unverified/i) });
  }
});

it.each([
  '2025-01-09T14:00:00Z', '2026-12-16T03:00:00Z', '2026-12-16T16:00:00Z',
])('returns the stored due time %s without claiming the task deadline changed', async stored => {
  const due_at = '2026-12-16T15:00:00Z';
  const { result, data, requests } = await call('swsd_update_task', { incident_id: id, task_id: 42, due_at },
    (_url, init) => init?.method === 'PUT' ? json({ ...liveTask, due_at }) : liveTaskPage([{ ...liveTask, due_at: stored }]));
  expect(requests.map(({ method }) => method)).toEqual(['PUT', 'GET']);
  expect(result.isError).toBe(true);
  expect(data).toMatchObject({ task: { id: 42, due_at: stored }, task_id: 42, acknowledged: true, verified: false,
    mismatched_fields: ['due_at'] });
  expect(data?.changed_fields).toBeUndefined();
});

it.each([true, false])('replays a bare ID-less contract item receipt (baseline readable=%s)', async readable => {
  const contractPath = `/contracts/${id}.json`;
  const itemPath = `/contracts/${id}/items.json`;
  const created_at = new Date(Date.now() - 80_000).toISOString();
  const item = { name: 'Example license', version: '1', tag: 'Example', quantity: 2, created_at, updated_at: created_at };
  let posted = false;
  const { data, requests, result } = await call('swsd_add_contract_item', {
    contract_id: id, name: item.name, version: item.version, tag: item.tag, quantity: item.quantity,
  }, (url, init) => {
    if (url.pathname === itemPath && init?.method === 'POST') {
      posted = true;
      return json(item);
    }
    if (url.pathname === contractPath) {
      if (!posted && !readable) return json({}, undefined, 503);
      return json({ id, items: posted ? [item] : [] });
    }
  });
  expect(requests.map(({ method, url }) => [method, url.pathname])).toEqual([
    ['GET', contractPath], ['POST', itemPath], ['GET', contractPath],
  ]);
  expect(JSON.parse(String(requests[1]?.body))).toEqual({ item: { name: item.name, version: item.version, tag: item.tag, qty: 2 } });
  expect(result.isError).toBeUndefined();
  expect(data).toMatchObject(readable ? { verified: true, item, note: expect.stringContaining('no item ID') }
    : { acknowledged: true, verified: false, contract_id: id });
});

it.each([
  { tool: 'swsd_update_contract', root: 'contract', fields: { status_name: 'Active' }, stored: { status: 'Active' } },
  { tool: 'swsd_update_hardware_asset', root: 'hardware', fields: { ip_address: '192.0.2.42' }, stored: { ip: '192.0.2.42' } },
  { tool: 'swsd_update_site', root: 'site', fields: { location: 'Office' }, stored: { location: 'Office' } },
  { tool: 'swsd_update_solution', root: 'solution', fields: { state: 'Approved' }, stored: { state: 'Approved' } },
])('reports observed mismatches instead of claiming all fields changed on $tool', async ({ tool, root, fields, stored }) => {
  const { requests, result, data } = await call(tool, { id, name: 'New name', ...fields }, (_url, init) => {
    if (init?.method === 'PUT') return root === 'contract' ? json({ id, name: 'New name', ...stored }) : new Response(null, { status: 204 });
    return json({ [root]: { id, name: 'Old name', ...stored } });
  });
  expect(requests.map(({ method }) => method)).toEqual(['PUT', 'GET']);
  expect(result.isError).toBe(true);
  expect(data).toMatchObject({ id, verified: false, mismatched_fields: ['name'] });
  expect(data?.changed_fields).toBeUndefined();
});

it('R10 verifies the hardware IP using the stored ip field', async () => {
  const ip = '192.0.2.42';
  const { data, requests, result } = await call('swsd_update_hardware_asset', { id, ip_address: ip },
    () => json({ hardware: { id, name: 'Hardware', ip } }));
  expect(result.isError).toBeUndefined();
  expect(data?.hardware_asset).toMatchObject({ id, ip });
  expect(JSON.parse(String(requests[0]?.body))).toEqual({ hardware: { ip_address: ip } });
});

it.each([204, 200])('uses the group identity read-back as stored evidence after HTTP %s', async status => {
  let reads = 0;
  const { requests, result, data } = await call('swsd_update_group', { id, name: 'Requested team' }, (_url, init) => {
    if (init?.method === 'PUT') return status === 204 ? new Response(null, { status }) : json({ id, name: 'Requested team' });
    if (++reads <= 2) return json({ group: { id, name: 'Existing team', is_user: false } });
    return json({}, undefined, 503);
  });
  expect(requests.map(({ method }) => method)).toEqual(['GET', 'PUT', 'GET']);
  expect(result.isError).toBe(true);
  expect(data).toMatchObject({ id, acknowledged: true, verified: false, mismatched_fields: ['name'] });
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('stored name did not match') });
});

it('R10 verifies group disablement and reports that SWSD retains the Group CI', async () => {
  const group = { id, name: 'Example team', is_user: false, disabled: false };
  let disabled = false;
  const respond: Responder = (_url, init) => {
    if (init?.method === 'DELETE') {
      disabled = true;
      return json('ok');
    }
    return json({ group: { ...group, disabled } });
  };
  const args = { id, confirm: true, confirm_id: id };
  const first = await call('swsd_delete_group', args, respond);
  expect(first.result.isError).toBeUndefined();
  expect(first.data).toMatchObject({ deleted: false, disabled: true });
  expect(first.result.content[0]).toMatchObject({ text: expect.stringContaining('configuration item of type Group') });
  expect(first.requests.map(request => request.method)).toEqual(['GET', 'DELETE', 'GET']);
  const second = await call('swsd_delete_group', args, respond);
  expect(second.data).toMatchObject({ deleted: false, disabled: true });
  expect(second.requests.map(request => request.method)).toEqual(['GET']);
});

it.each([
  ['site', { site: { id: null } }, 200, true],
  ['department', { id: null }, 200, true],
  ['category', { id, deleted: true }, 200, true],
  ['category', {}, 404, true],
  ['user', {}, 404, true],
  ['role', {}, 404, true],
  ['configuration_item', { error: { message: 'Expired token' } }, 401, false],
  ['site', { error: { message: 'Unauthorized' } }, 401, false],
  ['role', { id: null }, 200, false],
  ['category', { id: id + 1, deleted: true }, 200, false],
  ['group', { id, is_user: false, disabled: false }, 200, false],
] as const)('R10 verifies $0 with post-delete status $2 and supported body $3', async (resource, body, status, deleted) => {
  let confirmed = false;
  const { data, requests, result } = await call(`swsd_delete_${resource}`, { id, confirm: true, confirm_id: id }, (_url, init) => {
    if (init?.method === 'DELETE') {
      confirmed = true;
      return json('ok');
    }
    return confirmed ? json(body, undefined, status) : json({ id, name: 'Example record', is_user: false });
  });
  expect(Boolean(result.isError)).toBe(!deleted);
  expect(data).toMatchObject({ deleted, ...(!deleted && { acknowledged: true, verified: false }) });
  expect(requests.map(request => request.method)).toEqual(['GET', 'DELETE', 'GET']);
});

const ciTargetPath = `/configuration_items/${id}.json`;
const ciListPath = '/configuration_items.json';
const ciControl = { id: id + 1, name: 'Another CI' };
const ciPage = [ciControl, ...Array.from({ length: 24 }, (_, offset) => ({ id: id + 2 + offset }))];
const ciControlPath = `/configuration_items/${ciControl.id}.json`;
const ciUnauthorized = { error: { message: 'Unauthorized' } };
const ciFirstPage = {
  'x-current-page': '1', 'x-total-pages': '160', 'x-total-count': '4000', 'x-per-page': '25',
  link: `<${ciListPath}?page=2&per_page=25>; rel="next"`,
};

function replayCiDelete(control: Responder, envOverrides?: Partial<Env>) {
  let didDelete = false;
  return call('swsd_delete_configuration_item', { id, confirm: true, confirm_id: id }, (url, init) => {
    if (init?.method === 'DELETE') {
      didDelete = true;
      return new Response(null, { status: 204 });
    }
    if (url.pathname === ciTargetPath) {
      return didDelete ? json(ciUnauthorized, undefined, 401) : json({ id, name: 'Example CI' });
    }
    return control(url, init);
  }, undefined, undefined, undefined, envOverrides);
}

it.each(['flat', 'wrapped'])('verifies the CI detail 401 with exactly three post-DELETE reads (%s)', async shape => {
  const wrap = (row: { id: number }) => ({ configuration_item: { ...row, id: String(row.id) } });
  const { data, requests, result } = await replayCiDelete(url => {
    if (url.pathname === ciListPath && pageNumber(url) === 1) {
      return json(shape === 'flat' ? ciPage : { configuration_items: ciPage.map(wrap) }, ciFirstPage);
    }
    if (url.pathname === ciControlPath) return json(shape === 'flat' ? ciControl : wrap(ciControl));
  });
  expect(requests.map(({ method, url }) => [method, url.pathname, url.search])).toEqual([
    ['GET', ciTargetPath, '?page=1&per_page=25'], ['DELETE', ciTargetPath, ''],
    ['GET', ciTargetPath, ''], ['GET', ciListPath, '?page=1&per_page=25'], ['GET', ciControlPath, ''],
  ]);
  expect(result.isError).toBeUndefined();
  expect(data).toMatchObject({ deleted: true });
});

it.each([
  { 'x-current-page': '2' }, { 'x-total-count': '24' },
  { link: `<${ciListPath}?page=3>; rel="next"` },
  { link: '<https://apieu.samanage.com/configuration_items.json?page=2>; rel="next"' },
])('rejects contradictory CI list headers without another read (%j)', async headers => {
  const { data, requests, result } = await replayCiDelete(url => {
    if (url.pathname === ciListPath) return json(ciPage, { ...ciFirstPage, ...headers });
    if (url.pathname === ciControlPath) return json(ciControl);
  });
  expect(requests.slice(2).map(({ url }) => url.pathname)).toEqual([ciTargetPath, ciListPath]);
  expect(result.isError).toBe(true);
  expect(data).toMatchObject({ deleted: false, acknowledged: true, verified: false });
});

it.each([
  { scenario: 'denied list', listBody: ciUnauthorized, listStatus: 401 },
  { scenario: 'malformed list', listBody: { invalid: true } },
  { scenario: 'empty list', listBody: { configuration_items: [] } },
  { scenario: 'target still on page one', listBody: [ciControl, { id: String(id) }] },
  { scenario: 'malformed row', listBody: [ciControl, { id: null }] },
  { scenario: 'duplicate row', listBody: [ciControl, ciControl] },
  { scenario: 'denied detail', detailBody: ciUnauthorized, detailStatus: 401 },
  { scenario: 'non-200 detail with a matching ID', detailBody: ciControl, detailStatus: 202 },
  { scenario: 'malformed detail', detailBody: { configuration_item: null } },
  { scenario: 'wrong detail ID', detailBody: { id: ciControl.id + 1 } },
  { scenario: 'retryable detail failure', detailBody: {}, detailStatus: 503 },
])('reports an acknowledged CI DELETE with unconfirmed read access ($scenario)', async ({
  listBody, listStatus, detailBody, detailStatus,
}) => {
  const { data, requests, result } = await replayCiDelete(url => {
    if (url.pathname === ciListPath) return json(listBody ?? ciPage, ciFirstPage, listStatus);
    if (url.pathname === ciControlPath) return json(detailBody, { 'retry-after': '0' }, detailStatus);
  }, { SWSD_RETRY_MAX_ATTEMPTS: 3 });
  expect(requests.slice(2).map(({ url }) => url.pathname)).toEqual([
    ciTargetPath, ciListPath, ...(listBody === undefined ? [ciControlPath] : []),
  ]);
  expect(result.isError).toBe(true);
  expect(data).toMatchObject({ deleted: false, acknowledged: true, verified: false });
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('read access could not be confirmed') });
});

it('caps all five confirmed CI requests and returns when the control read times out', async () => {
  const timeout = AbortSignal.timeout;
  const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(5));
  try {
    const { data, requests, result } = await replayCiDelete((url, init) => {
      if (url.pathname === ciListPath && pageNumber(url) === 1) return json(ciPage, ciFirstPage);
      if (url.pathname !== ciControlPath) return undefined;
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) throw new Error('Control request is missing its timeout signal');
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }, { SWSD_REQUEST_TIMEOUT_MS: 300_000, SWSD_RETRY_MAX_ATTEMPTS: 3 });
    expect(requests).toHaveLength(5);
    expect(timeoutSpy.mock.calls).toEqual(Array.from({ length: 5 }, () => [8_000]));
    expect(result.isError).toBe(true);
    expect(data).toMatchObject({ deleted: false, acknowledged: true, verified: false });
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('read access could not be confirmed') });
  } finally {
    timeoutSpy.mockRestore();
  }
});

it('does not accept a CI 401 on DELETE as a deletion receipt', async () => {
  const { requests, result, data } = await call('swsd_delete_configuration_item', { id, confirm: true, confirm_id: id },
    (_url, init) => init?.method === 'DELETE' ? json({ error: { message: 'Unauthorized' } }, undefined, 401) : json({ id, name: 'Example CI' }));
  expect(requests.map(({ method }) => method)).toEqual(['GET', 'DELETE']);
  expect(result.isError).toBe(true);
  expect(data?.deleted).toBeUndefined();
});

it.each(['groups', 'roles'])('R10 searches %s by order-independent name tokens', async resource => {
  const { data } = await call(`swsd_list_${resource}`, { query: 'Desk, Help' }, url => json([
    { id: 2, name: 'Help Desk Backup' }, { id: 3, name: 'Help Desk' }, { id: 4, name: 'Help Center' },
  ], capturedPaging(url, 3)));
  expect(data?.[resource]).toMatchObject([{ id: 3 }, { id: 2 }]);
});

it.each([{ id: 9 }, { id: '9', name: '' }, undefined, null])('R9 #13 reserves Uncategorized for verified empty categories (%j)', async category => {
  const { data, result, followUp } = await call('swsd_ticket_stats', statsWindow,
    url => json([{ ...incident, category }], capturedPaging(url, 1)), undefined, undefined, { ...statsWindow, result_format: 'coverage' });
  const breakdown = [{ category: category === null ? 'Uncategorized' : 'Unknown', count: 1 }];
  expect(data).toMatchObject({ totals: { total: 1 }, by_category: breakdown });
  expect(followUp?.structuredContent).toMatchObject({ totals: { total: 1 }, scanned: { by_category: breakdown } });
  if (category !== null) expect(result._meta).toMatchObject({ 'swsd/ticketStatsMetricEvidence': { by_category: 'unresolved_labels' } });
});

it.each([true, false])('R9 #14 validates published and bare time track list rows (wrapped=%s)', async wrapped => {
  const track = { id: 42, name: 'Existing', minutes: '30' };
  const run = (total: number) => call('swsd_list_time_tracks', { object_type: 'changes', id },
    url => json([wrapped ? { time_track: track } : track], capturedPaging(url, total)));
  const valid = await run(1);
  expect(valid.data).toMatchObject({ time_tracks: [{ id: 42, name: 'Existing', minutes_parsed: 30 }], pagination: { total: 1 } });
  expect((await run(2)).result.isError).toBe(true);
});
