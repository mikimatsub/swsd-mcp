import { z } from 'zod';

export const IncidentSummaryOutput = z.object({
  id: z.number().int(),
  number: z.number().int().optional(),
  name: z.string(),
  state: z.string().optional(),
  priority: z.string().optional(),
  assignee_email: z.string().optional(),
  requester_email: z.string().optional(),
  category: z.string().optional(),
  group: z.string().optional().describe('Group Assignment queue name.'),
  subcategory: z.string().optional(),
  origin: z.string().optional(),
  created_by_email: z.string().optional(),
  updated_at: z.string().optional(),
  url: z.string().optional().describe('SWSD UI URL from href_account_domain.'),
});

export const CandidateScanOutput = z.object({
  candidates_scanned: z.number().int().describe('Raw SWSD rows examined before local filters.'),
  matches_in_page: z.number().int().describe('Rows returned from the fetched candidate page.'),
  unscanned_candidates_remain: z.boolean().describe('True when later candidate pages exist, even if this page has no matches.'),
  client_filter_applied: z.boolean().describe('True when the tool applied one or more filters to the fetched rows.'),
  incomplete: z.literal(true).optional().describe('SWSD returned inconsistent pagination or duplicate or unreadable rows.'),
});

export const IncidentListFiltersOutput = z.record(z.string(), z.unknown()).describe(
  'Effective filters, including normalized identities and date cutoffs. Active text includes its original trimmed query and effective query_match mode.',
);
