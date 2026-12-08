import { mountApp } from '../shared/host.js';
import { el, clear } from '../shared/dom.js';
import { renderError } from '../shared/error.js';
import { barPercent, breakdownRows, countValue, formatHours, formatWindowDate } from './logic.js';
import type { LegacyTicketStatsOutput, TicketStatsMetricEvidence, TicketStatsOutput } from '../../schemas/ticketStats.js';

export type Payload = LegacyTicketStatsOutput | TicketStatsOutput;
const root = document.getElementById('root');
if (!root) throw new Error('ticket-stats UI: missing root');
const rootEl = root;

mountApp<Payload>({
  name: 'swsd-mcp/ticket-stats',
  version: '1.0.0',
  onResult: (data, meta) => renderPayload(rootEl, data, meta),
  onError: ({ message }) => renderError(rootEl, message),
}).catch((err: unknown) => {
  console.error('ticket-stats: failed to connect MCP App', err);
  renderError(rootEl, 'Unable to connect to the app host.');
});

export function renderPayload(target: HTMLElement, data: Payload | null | undefined, meta?: Record<string, unknown>): void {
  clear(target);
  const total = countValue(data?.totals?.total);
  const coverage = data && 'scanned' in data ? data : undefined;
  const legacy = data && !('scanned' in data) ? data : undefined;
  const scanned = coverage?.scanned;
  const breakdown = scanned ?? legacy;
  const observedOnly = legacy?.scan?.truncated === true;
  const evidence = meta?.['swsd/ticketStatsMetricEvidence'] as TicketStatsMetricEvidence | undefined;
  const scannedTotal = countValue(scanned?.counts?.total ?? legacy?.totals?.total) ?? 0;
  const from = formatWindowDate(data?.window?.from);
  const to = formatWindowDate(data?.window?.to);
  target.appendChild(el('header', undefined, [
    el('h1', undefined, ['Ticket Stats']),
    el('p', { id: 'window', title: from + ' – ' + to }, [from + ' – ' + to]),
    ...(coverage?.scope ? [el('p', undefined, [coverage.scope.group ?? ('Group ID ' + String(coverage.scope.assigned_to_group))])] : []),
  ]));
  const tiles = el('div', { class: 'kpis', 'aria-label': 'Ticket totals' });
  const metrics = [
    ['Total', 'total', ''],
    ['Open', 'open', ''],
    ['Created', 'created_in_window', ''],
    ['Resolved', 'resolved_in_window', ''],
    ['Breached', 'breached', 'breached'],
    ['Unassigned', 'unassigned', ''],
  ] as const;
  const numberFormat = new Intl.NumberFormat();
  for (const [label, key, tone] of metrics) {
    const count = observedOnly ? null : countValue(data?.totals?.[key]);
    const observed = countValue(scanned?.counts?.[key] ?? legacy?.totals?.[key]);
    const qualification = key === 'total' || key === 'created_in_window' ? undefined : evidence?.[key];
    const note = count === null ? (observed === null ? undefined : numberFormat.format(observed) + ' observed')
      : qualification === 'lower_bound' ? 'Lower bound' : qualification === 'recorded' ? 'Recorded' : undefined;
    tiles.appendChild(el('div', { class: 'kpi ' + tone }, [
      el('span', { class: 'kpi-label', title: label }, [label]),
      el('strong', { class: count === null ? 'kpi-value unknown' : 'kpi-value' }, [count === null ? 'Unknown' : numberFormat.format(count)]),
      ...(note ? [el('small', undefined, [note])] : []),
    ]));
  }
  target.appendChild(tiles);
  target.appendChild(el('p', { class: 'resolution' }, [
    'Median resolution from scanned tickets: ', el('strong', undefined, [formatHours(breakdown?.median_resolution_hours)]),
  ]));
  if (data?.scan?.truncated) {
    target.appendChild(el('p', { class: 'notice', role: 'status' }, [
      'Partial scan. Exact totals depend on the coverage of each date query.',
    ]));
  }
  if (scannedTotal === 0) {
    target.appendChild(el('p', { class: 'empty' }, [total === 0 && !observedOnly
      ? 'No incidents match this window and scope.' : 'No matching incidents were found in the scanned rows.']));
  } else {
    const breakdowns = el('div', { class: 'breakdowns' });
    const groups = [
      ['By state', breakdown?.by_state, 'state', undefined],
      ['By priority', breakdown?.by_priority, 'priority', undefined],
      ['By assignee · Top 10', breakdown?.by_assignee, 'email', 10],
      ['By category · Top 10', breakdown?.by_category, 'category', 10],
    ] as const;
    for (const [heading, values, key, limit] of groups) {
      const section = el('section', { class: 'breakdown' }, [el('h2', undefined, [heading])]);
      if (key === 'email' && evidence?.by_assignee === 'lower_bound') {
        section.appendChild(el('p', { class: 'notice', role: 'status' }, [
          'Assignee breakdown incomplete. Displayed counts are lower bounds.',
        ]));
      }
      const rows = breakdownRows(values, key, limit);
      if (rows.length === 0) {
        section.appendChild(el('p', { class: 'empty' }, ['No data available.']));
      } else {
        const body = el('tbody');
        for (const row of rows) {
          const bar = el('span', { class: 'bar', 'aria-hidden': 'true' });
          bar.style.width = String(barPercent(row.count, scannedTotal)) + '%';
          body.appendChild(el('tr', undefined, [
            el('td', { class: 'label', title: row.label }, [row.label]),
            el('td', { class: 'numeric' }, [numberFormat.format(row.count)]),
            el('td', { class: 'share', 'aria-label': String(Math.round(barPercent(row.count, scannedTotal))) + '% of scanned tickets' }, [
              el('span', { class: 'track' }, [bar]),
            ]),
          ]));
        }
        section.appendChild(el('table', { 'aria-label': heading }, [
          el('thead', undefined, [el('tr', undefined, [
            el('th', { scope: 'col' }, ['Name']),
            el('th', { scope: 'col', class: 'numeric' }, ['Count']),
            el('th', { scope: 'col', class: 'share' }, ['Share']),
          ])]), body,
        ]));
      }
      breakdowns.appendChild(section);
    }
    target.appendChild(breakdowns);
  }
  target.appendChild(el('p', { class: 'footnote' }, [
    `${numberFormat.format(scannedTotal)} ${data?.scan?.truncated ? 'observed matching' : 'matching'} tickets across ${data?.scan?.pages_scanned ?? 0} scanned pages. States are current.` +
    (scanned ? ` Resolution timestamps were unavailable on ${scanned.missing_resolved_at} scanned tickets. ` +
      `SLA data was unavailable on ${scanned.missing_sla_data} scanned open tickets.` : ''),
  ]));
}
