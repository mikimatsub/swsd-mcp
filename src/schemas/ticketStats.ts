import { z } from 'zod';
import { IsoDateOrDateTimeInput, MAX_LABEL_CHARS } from './limits.js';

export const TicketStatsInput = z.object({
  from: IsoDateOrDateTimeInput.optional().describe('Inclusive window start. Date-only values mean UTC midnight. Defaults to seven days before to.'),
  to: IsoDateOrDateTimeInput.optional().describe('Exclusive window end. Date-only values mean UTC midnight. Defaults to now.'),
  assigned_to_group: z.number().int().positive().optional().describe('Group Assignment queue ID applied to both date scans.'),
  group: z.string().trim().min(1).max(MAX_LABEL_CHARS).optional()
    .describe('Exact assignment team name. Use either group or assigned_to_group.'),
  result_format: z.enum(['coverage']).optional()
    .describe('Opt in to per-stream coverage and observed counts. Omit for the original structured result.'),
  max_pages: z.number().int().min(1).max(10).default(10).describe('Total page budget shared by the created and updated scans (1-10).'),
  per_page: z.number().int().min(1).max(100).default(100).describe('Requested results per page (1-100).'),
});
export type TicketStatsInput = z.infer<typeof TicketStatsInput>;

const Count = z.number().int().nonnegative();
const Counts = {
  total: Count, open: Count, resolved_in_window: Count, created_in_window: Count, breached: Count, unassigned: Count,
};
const Window = z.strictObject({ from: z.iso.datetime(), to: z.iso.datetime() });
const Breakdown = {
  by_state: z.array(z.strictObject({ state: z.string(), count: Count })),
  by_priority: z.array(z.strictObject({ priority: z.string(), count: Count })),
  by_assignee: z.array(z.strictObject({ email: z.string(), count: Count })).max(10),
  by_category: z.array(z.strictObject({ category: z.string(), count: Count })).max(10),
  median_resolution_hours: z.number().nonnegative().nullable(),
};
const Scan = z.strictObject({ pages_scanned: Count.max(10), truncated: z.boolean() });
export const LegacyTicketStatsOutput = z.strictObject({
  window: Window,
  totals: z.strictObject(Counts),
  ...Breakdown,
  scan: Scan,
});
export type LegacyTicketStatsOutput = z.infer<typeof LegacyTicketStatsOutput>;

const Stream = z.strictObject({
  pages_scanned: Count.max(10),
  rows_scanned: Count,
  upstream_candidates: Count.nullable().describe('Validated upstream count for this date query before local window checks.'),
  unreadable_timestamps: Count,
  complete: z.boolean(),
  stop_reason: z.enum(['not_started', 'budget', 'inconsistent', 'page_limit', 'unreadable_timestamp', 'exhausted']),
});
export const TicketStatsOutput = z.strictObject({
  window: Window,
  scope: z.strictObject({ assigned_to_group: Count, group: z.string().optional() }).nullable(),
  totals: z.strictObject({
    total: Count.nullable(), open: Count.nullable(), resolved_in_window: Count.nullable(),
    created_in_window: Count.nullable(), breached: Count.nullable(), unassigned: Count.nullable(),
  }).describe('Exact counts for the requested window and scope. Null when the collected data cannot establish the count.'),
  scanned: z.strictObject({
    counts: z.strictObject(Counts),
    ...Breakdown,
    resolution_duration_samples: Count,
    missing_resolved_at: Count,
    missing_sla_data: Count,
    missing_state: Count,
    missing_assignee: Count,
    conflicting_projections: Count.optional(),
  }).describe('Counts and breakdowns for the tickets actually observed in the window.'),
  scan: Scan.extend({
    inconsistent_membership: z.boolean(),
    created: Stream, updated: Stream,
  }),
});
export type TicketStatsOutput = z.infer<typeof TicketStatsOutput>;

/** Metric labels carried in MCP result metadata for the published default shape. */
export interface TicketStatsMetricEvidence {
  open?: 'lower_bound';
  resolved_in_window?: 'recorded';
  breached?: 'lower_bound';
  unassigned?: 'lower_bound';
  by_assignee?: 'lower_bound';
}
