// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ onResult: (_data: unknown, _meta?: Record<string, unknown>) => {} }));
vi.mock('../../../src/ui/shared/host.js', () => ({
  mountApp: async (options: { onResult: typeof host.onResult }) => { host.onResult = options.onResult; },
}));

beforeEach(async () => {
  vi.resetModules();
  document.body.replaceChildren();
  const root = document.createElement('main');
  root.id = 'root';
  for (const [tag, id] of [['h1', 'title'], ['input', 'search'], ['tbody', 'rows'], ['p', 'empty']]) {
    const element = document.createElement(tag!);
    element.id = id!;
    root.appendChild(element);
  }
  document.body.appendChild(root);
  await import('../../../src/ui/incident-list/index.js');
});

describe('incident list count rendering', () => {
  it.each(['incidents', 'my incidents', 'queue'])('R2-15 shows and clears a terminal partial-results notice for %s', () => {
    const page = { incidents: [{ id: 1, name: 'Example' }], pagination: { has_more: false, matched_total: null } };
    host.onResult(page, { 'swsd/incomplete': true });
    const notice = document.querySelector<HTMLElement>('[role="status"]');
    expect(notice?.hidden).toBe(false);
    expect(notice?.textContent).toContain('Partial results');
    host.onResult(page);
    expect(notice?.hidden).toBe(true);
  });

  it('shows the visible count instead of an upstream candidate total', () => {
    host.onResult({ incidents: [{ id: 1234567, name: 'Synthetic' }],
      pagination: { total: 200, total_scope: 'upstream', matched_total: null } });
    expect(document.getElementById('title')?.textContent).toBe('Incidents (1 shown)');
    expect(document.getElementById('rows')?.children).toHaveLength(1);
  });

  it('uses the known matched total and updates the shown count after search', () => {
    host.onResult({ incidents: [{ id: 1234567, name: 'Alpha' }, { id: 1234568, name: 'Beta' }],
      pagination: { total: 200, total_scope: 'upstream', matched_total: 2 } });
    expect(document.getElementById('title')?.textContent).toBe('Incidents (2 of 2)');
    const search = document.getElementById('search') as HTMLInputElement;
    search.value = 'Alpha';
    search.dispatchEvent(new Event('input'));
    expect(document.getElementById('title')?.textContent).toBe('Incidents (1 of 2)');
  });

  it('preserves totals for legacy responses with a trustworthy scope', () => {
    host.onResult({ incidents: [{ id: 1234567, name: 'Synthetic' }],
      pagination: { total: 20, total_scope: 'filtered' } });
    expect(document.getElementById('title')?.textContent).toBe('Incidents (1 of 20)');
  });

  it.each([
    { page: 2, total: 2, matched_total: null, has_more: false, message: 'No matches on this page' },
    { page: 1, total: 0, matched_total: 0, has_more: false, message: 'No incidents match the current filter.' },
    { page: 1, total: 2, matched_total: null, has_more: true, message: 'No matches on this page. More candidate pages are available.' },
    { page: 3, total: 2, matched_total: 2, has_more: false, message: 'No matches on this page' },
    { page: 1, total: 2, matched_total: 2, has_more: true, message: 'No matches on this page. More candidate pages are available.' },
    { page: 1, total: 0, matched_total: undefined, has_more: false, message: 'No matches on this page' },
  ])('shows the empty-state message for page $page and matched_total $matched_total', ({ message, ...pagination }) => {
    host.onResult({ incidents: [], pagination: { ...pagination, total_scope: 'upstream' } });
    const empty = document.getElementById('empty');
    expect(empty?.hidden).toBe(false);
    expect(empty?.textContent).toBe(message);
  });

  it('shows the positive filter total in the title when the page is empty', () => {
    host.onResult({ incidents: [], pagination: { total: 2, total_scope: 'filtered', matched_total: 2 } });
    expect(document.getElementById('title')?.textContent).toBe('Incidents (2 matches)');
  });
});

it('renders compact incident context as text within the existing name cell', () => {
  host.onResult({ incidents: [{ id: 1, name: 'Device request', group: '<b>Help Desk</b>', subcategory: 'Laptop',
    origin: 'Portal', created_by_email: 'operator@example.test' }] });
  const context = document.querySelector('#rows .incident-context');
  expect(context?.textContent).toContain('<b>Help Desk</b>');
  expect(context?.textContent).toContain('Laptop');
  expect(context?.textContent).toContain('Portal');
  expect(context?.textContent).toContain('operator@example.test');
  expect(context?.querySelector('b')).toBeNull();
  expect(document.querySelector('#rows tr')?.children).toHaveLength(6);
});
