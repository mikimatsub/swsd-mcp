// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import { EnvSchema } from '../../../src/config/env.js';
import { createSwsdClient } from '../../../src/swsd/client.js';
import { registerTicketStats } from '../../../src/tools/incidents/ticketStats.js';
import type { renderPayload as RenderPayloadFn, Payload } from '../../../src/ui/ticket-stats/index.js';
import { LegacyTicketStatsOutput, type TicketStatsOutput } from '../../../src/schemas/ticketStats.js';
import type { MountAppOptions } from '../../../src/ui/shared/host.js';
import fixture from '../../../screenshots/fixtures/ticket-stats.json';
import legacyFixture from '../../fixtures/ticket-stats-3.6.0.json';

const { host } = vi.hoisted(() => ({ host: vi.fn().mockResolvedValue({}) }));
vi.mock('../../../src/ui/shared/host.js', () => ({ mountApp: host }));
let renderPayload: typeof RenderPayloadFn;
let root: HTMLElement;
beforeEach(async () => {
  document.body.replaceChildren();
  root = document.createElement('main');
  root.id = 'root';
  document.body.appendChild(root);
  vi.resetModules();
  ({ renderPayload } = await import('../../../src/ui/ticket-stats/index.js'));
});
afterEach(() => vi.unstubAllGlobals());

describe('ticket stats widget rendering', () => {
  it('renders the registered default result with per-metric qualifications and exact ticket counts', async () => {
    const from = '2026-11-01';
    const to = '2026-11-06';
    vi.stubGlobal('fetch', async () => Response.json([{
      id: 10, created_at: '2026-11-03T00:00:00Z', updated_at: '2026-11-04T00:00:00Z',
    }], { headers: { 'x-total-count': '1', 'x-total-pages': '1' } }));
    const env = EnvSchema.parse({ SWSD_BASE_URL: 'https://api.samanage.com/', SWSD_RETRY_MAX_ATTEMPTS: 0 });
    const server = new McpServer({ name: 'widget-fixture', version: '0.0.0' });
    const token = 'FIXTURE_TOKEN';
    registerTicketStats(server, { env, profile: 'agent', client: createSwsdClient({ env, token }), enabledTools: [], token });
    const client = new Client({ name: 'widget-fixture', version: '0.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      await client.listTools();
      const result = await client.callTool({ name: 'swsd_ticket_stats', arguments: { from, to } });
      expect(result.isError).toBeUndefined();
      const options = host.mock.calls.at(-1)?.[0] as MountAppOptions<Payload>;
      options.onResult(LegacyTicketStatsOutput.parse(result.structuredContent), result._meta as Record<string, unknown>);
      const tiles = [...root.querySelectorAll('.kpi')];
      expect(tiles.map(tile => tile.querySelector('strong')?.textContent)).toEqual(['1', '0', '1', '0', '0', '0']);
      expect(tiles.map(tile => tile.querySelector('small')?.textContent)).toEqual([
        undefined, 'Lower bound', undefined, 'Recorded', 'Lower bound', 'Lower bound',
      ]);
      expect(root.querySelector('[role="status"]')?.textContent).toContain('Assignee breakdown incomplete');
      options.onResult(legacyFixture);
      expect(root.querySelector('.kpi small')?.textContent).toBe('120 observed');
      expect(root.textContent).not.toContain('Lower bound');
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('R2-1 renders a saved truncated 3.6.0 response as observations with all four breakdowns', () => {
    renderPayload(root, legacyFixture);
    expect(root.querySelector('.kpi-value')?.textContent).toBe('Unknown');
    expect(root.querySelector('.kpi small')?.textContent).toBe('120 observed');
    expect(root.querySelectorAll('table')).toHaveLength(4);
    expect(root.querySelector('.footnote')?.textContent).toContain('120 observed matching tickets');
  });

  it('renders all six KPI tiles, median, four tables and partial scan notice', () => {
    renderPayload(root, fixture);
    expect(Array.from(root.querySelectorAll('.kpi-value'), el => el.textContent)).toEqual(Array(6).fill('Unknown'));
    // Text placeholders use the compact style so narrow KPI tiles do not truncate them.
    expect(root.querySelectorAll('.kpi-value.unknown')).toHaveLength(6);
    expect(root.querySelector('.kpi small')?.textContent).toBe('120 observed');
    expect(root.querySelector('.resolution')?.textContent).toBe('Median resolution from scanned tickets: 18.5 h');
    expect(root.querySelectorAll('table')).toHaveLength(4);
    expect(root.querySelector('[role="status"]')?.textContent).toContain('Partial scan');
    expect(root.querySelector('#window')?.textContent).not.toContain('2026-10-28T');
  });
  it('gives every table aligned numeric and share column classes and proportional bars', () => {
    renderPayload(root, fixture);
    for (const table of root.querySelectorAll('table')) {
      expect(Array.from(table.querySelectorAll('thead th'), el => el.className)).toEqual(['', 'numeric', 'share']);
      for (const row of table.querySelectorAll('tbody tr')) {
        expect(Array.from(row.children, el => el.className)).toEqual(['label', 'numeric', 'share']);
      }
    }
    const width = root.querySelector<HTMLElement>('table .bar')?.style.width;
    expect(width).toMatch(/%$/);
    expect(Number.parseFloat(width ?? '')).toBeCloseTo(38 / 120 * 100, 4);
  });
  it('renders untrusted strings as text with full tooltips, without markup or event handlers', () => {
    const attack = '<img src=x onerror=alert(1)>';
    renderPayload(root, { ...fixture, scanned: {
      ...fixture.scanned, by_category: [{ category: attack, count: 120 }], by_assignee: [{ email: attack, count: 1 }],
    } });
    expect(root.querySelector('img, script')).toBeNull();
    expect(root.querySelector('[onerror]')).toBeNull();
    const labels = Array.from(root.querySelectorAll('.label')).filter(el => el.textContent === attack);
    expect(labels).toHaveLength(2);
    expect(labels.every(el => el.getAttribute('title') === attack)).toBe(true);
  });
  it('shows an empty state and null median; clears previous output on subsequent results', () => {
    renderPayload(root, fixture);
    const counts = { total: 0, open: 0, resolved_in_window: 0, created_in_window: 0, breached: 0, unassigned: 0 };
    renderPayload(root, { ...fixture, totals: counts, scanned: { ...fixture.scanned, counts, median_resolution_hours: null },
      scan: { ...fixture.scan, pages_scanned: 2, truncated: false } });
    expect(root.querySelectorAll('table')).toHaveLength(0);
    expect(root.querySelector('.empty')?.textContent).toBe('No incidents match this window and scope.');
    expect(root.querySelector('.resolution')?.textContent).toBe('Median resolution from scanned tickets: —');
    expect(root.querySelector('.notice')).toBeNull();
    renderPayload(root, fixture);
    expect(root.querySelectorAll('.kpi')).toHaveLength(6);
    expect(root.querySelectorAll('table')).toHaveLength(4);
  });
  it('tolerates malformed payloads and missing breakdowns', () => {
    expect(() => renderPayload(root, undefined)).not.toThrow();
    expect(root.querySelector('.empty')).not.toBeNull();
    renderPayload(root, { scanned: { counts: { total: 1 } } } as TicketStatsOutput);
    expect(root.querySelectorAll('.breakdown .empty')).toHaveLength(4);
  });
  it('routes host errors to the shared error state and recovers on the next result', () => {
    const options = host.mock.calls.at(-1)?.[0] as { onResult: (data: TicketStatsOutput) => void; onError: (error: { message: string }) => void };
    options.onResult(fixture);
    options.onError({ message: '<img src=x onerror=alert(1)> Forbidden.' });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Forbidden.');
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.kpis')?.closest<HTMLElement>('.error-content')?.hidden).toBe(true);
    options.onResult(fixture);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.querySelectorAll('.kpi')).toHaveLength(6);
  });
});
