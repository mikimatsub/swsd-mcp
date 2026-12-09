import { z } from 'zod';
import { CustomFieldsArray } from './customFieldWrite.js';
import {
  EmailInput,
  IsoDateOrDateTimeInput,
  MAX_FILTER_ITEMS,
  MAX_LABEL_CHARS,
  MAX_LONG_TEXT_CHARS,
  MAX_PAGE,
  MAX_QUERY_CHARS,
  RelativeTimeAliasInput,
  RELATIVE_TIME_DESCRIPTION,
} from './limits.js';

export const ListIncidentsInput = z.object({
  page: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE)
    .default(1)
    .describe('Page number (1-indexed).'),
  per_page: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(25)
    .describe('Requested results per page (1-100). SWSD may return a different effective page size.'),
  states: z
    .array(z.string().min(1).max(MAX_LABEL_CHARS))
    .max(MAX_FILTER_ITEMS)
    .optional()
    .describe('Filter to incidents matching ANY of these states (e.g. ["New", "Assigned"]).'),
  priorities: z
    .array(z.string().min(1).max(MAX_LABEL_CHARS))
    .max(MAX_FILTER_ITEMS)
    .optional()
    .describe('Filter to incidents matching ANY of these priorities (e.g. ["High", "Medium"]).'),
  categories: z
    .array(z.string().min(1).max(MAX_LABEL_CHARS))
    .max(MAX_FILTER_ITEMS)
    .optional()
    .describe('Filter to incidents matching ANY of these category names.'),
  assignee_email: EmailInput
    .optional()
    .describe('Filter server-side to incidents assigned to the verified personal group for this email.'),
  requester_email: EmailInput
    .optional()
    .describe('Filter to incidents requested by this email.'),
  updated_from: IsoDateOrDateTimeInput
    .optional()
    .describe('Filter to incidents updated on or after this ISO date or datetime (YYYY-MM-DD or RFC 3339).'),
  updated_within: RelativeTimeAliasInput
    .optional()
    .describe(RELATIVE_TIME_DESCRIPTION),
  updated_to: IsoDateOrDateTimeInput
    .optional()
    .describe('Filter to incidents updated on or before this ISO date or datetime. Date-only upper bounds include the tenant calendar day. With no lower bound, defaults to 1970-01-01.'),
  created_from: IsoDateOrDateTimeInput
    .optional()
    .describe('Filter to incidents created on or after this ISO date or datetime (YYYY-MM-DD or RFC 3339).'),
  created_to: IsoDateOrDateTimeInput
    .optional()
    .describe('Filter to incidents created on or before this ISO date or datetime. With no lower bound, defaults to 1970-01-01.'),
  sites: z
    .array(z.string().min(1).max(MAX_LABEL_CHARS))
    .max(MAX_FILTER_ITEMS)
    .optional()
    .describe('Filter to incidents at any of these site names (use swsd_list_sites to discover).'),
  departments: z
    .array(z.string().min(1).max(MAX_LABEL_CHARS))
    .max(MAX_FILTER_ITEMS)
    .optional()
    .describe('Filter to incidents in any of these department names.'),
  assigned_to_group: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Filter the Group Assignment queue by ID. Use swsd_list_groups to find the queue.'),
  state_is_not: z
    .array(z.string().min(1).max(MAX_LABEL_CHARS))
    .max(MAX_FILTER_ITEMS)
    .optional()
    .describe('Negative state filter: exclude incidents in any of these states (e.g. ["Resolved", "Closed"] to see only open work).'),
  sort_by: z
    .enum(['created_at', 'updated_at', 'priority', 'name', 'due_at'])
    .optional()
    .describe('Sort key. Default is SWSD-side (typically updated_at desc).'),
  sort_order: z
    .enum(['ASC', 'DESC'])
    .optional()
    .describe('Sort direction. Use uppercase per SWSD convention.'),
  query: z.string().max(MAX_QUERY_CHARS).optional().describe(
    'Search text. With an upstream filter, matches literal words against title, visible description or ticket number on the fetched page. With only page-local filters, applies those filters to native SWSD search results. Blank text is ignored.',
  ),
  query_match: z.enum(['any', 'all']).optional().describe(
    'Default any preserves native query text or matches any literal word when text is checked locally. All requires every word and uses uppercase AND in native search.',
  ),
  created_by_email: EmailInput.optional().describe('Filter server-side by the requester record for the incident creator.'),
  unassigned: z.boolean().optional().describe('True matches an explicitly empty Assigned to field on the fetched page, including tickets in a queue.'),
  subcategories: z.array(z.string().trim().min(1).max(MAX_LABEL_CHARS)).max(MAX_FILTER_ITEMS).optional()
    .describe('Match any of these subcategory names on the fetched page, ignoring case.'),
  origins: z.array(z.string().trim().min(1).max(MAX_LABEL_CHARS)).max(MAX_FILTER_ITEMS).optional()
    .describe('Match any of these origins on the fetched page, ignoring case.'),
  custom_field: z.object({
    name: z.string().trim().min(1).max(MAX_LABEL_CHARS),
    value: z.union([z.string().max(MAX_LONG_TEXT_CHARS), z.boolean(), z.number()]),
  }).optional().describe('Match a custom field on the fetched page by case-insensitive name and exact string, boolean or numeric value.'),
});

export const GetIncidentInput = z.object({
  id: z
    .number()
    .int()
    .positive()
    .describe(
      'SWSD incident reference. Accepts either the internal id (>=7 digits, e.g. 180457930) or the human-facing number (<=6 digits, e.g. 60310). The handler auto-detects via digit count.',
    ),
  detail_level: z
    .enum(['short', 'long'])
    .default('short')
    .describe(
      'Use "long" to include comments, attachments, audits, SLA data, tags, ' +
        'statistics, satisfaction, and resolution detail in one call. Default ' +
        '"short" is faster and cheaper. Recommend "long" when the user asks ' +
        '"show me everything about ticket X" or wants comments/attachments/audits.',
    ),
});

const GroupName = z.string().max(MAX_LABEL_CHARS);
const SubcategoryName = z.string().max(MAX_LABEL_CHARS).optional()
  .describe('Exact subcategory name. Supply category_name in the same call.');
const CcEmails = z.array(EmailInput).max(50);

export const CreateIncidentInput = z.object({
  name: z
    .string()
    .min(1)
    .max(200)
    .describe('Short incident title (required).'),
  description: z
    .string()
    .max(MAX_LONG_TEXT_CHARS)
    .optional()
    .describe('Long-form description of the issue. Plain text or HTML.'),
  priority: z
    .string()
    .max(MAX_LABEL_CHARS)
    .optional()
    .describe('Priority name (e.g., "Low", "Medium", "High"). Tenant-specific values.'),
  requester_email: EmailInput
    .optional()
    .describe('Email of the user the ticket is for. Defaults to the token owner if omitted.'),
  assignee_email: EmailInput
    .optional()
    .describe('Email of the agent to assign on creation. Use swsd_assign_incident later instead if you want to defer.'),
  category_name: z
    .string()
    .max(MAX_LABEL_CHARS)
    .optional()
    .describe('Category name (must match an existing SWSD category — see swsd_list_categories).'),
  site_name: z
    .string()
    .max(MAX_LABEL_CHARS)
    .optional()
    .describe('Site name (see swsd_list_sites).'),
  department_name: z
    .string()
    .max(MAX_LABEL_CHARS)
    .optional()
    .describe('Department name (see swsd_list_departments).'),
  group_name: GroupName.min(1).optional().describe('Exact full name of the Group Assignment queue.'),
  subcategory_name: SubcategoryName,
  due_at: IsoDateOrDateTimeInput.optional().describe('Incident due date or datetime with an explicit timezone.'),
  cc: CcEmails.optional().describe('Initial CC email addresses (up to 50).'),
  custom_fields: CustomFieldsArray,
});

export const UpdateIncidentInput = z.object({
  id: z
    .number()
    .int()
    .positive()
    .describe(
      'SWSD incident reference. Accepts either the internal id (>=7 digits, e.g. 180457930) or the human-facing number (<=6 digits, e.g. 60310). The handler auto-detects via digit count.',
    ),
  name: z.string().min(1).max(200).optional().describe('New short title.'),
  description: z.string().max(MAX_LONG_TEXT_CHARS).optional().describe('New description (replaces existing).'),
  priority: z.string().max(MAX_LABEL_CHARS).optional().describe('New priority name.'),
  category_name: z.string().max(MAX_LABEL_CHARS).optional().describe('New category name.'),
  site_name: z.string().max(MAX_LABEL_CHARS).optional().describe('New site name.'),
  department_name: z.string().max(MAX_LABEL_CHARS).optional().describe('New department name.'),
  group_name: GroupName.optional().describe('Exact full queue name. Use an empty string to clear Group Assignment.'),
  subcategory_name: SubcategoryName,
  due_at: CreateIncidentInput.shape.due_at,
  requester_email: EmailInput.optional().describe('Email of the new requester.'),
  cc: CcEmails.optional().describe('CC addresses to add. An empty list makes no additions.'),
  cc_remove: CcEmails.optional().describe('CC addresses to remove. The tool preserves other recipients when replacing the upstream CC list.'),
  custom_fields: CustomFieldsArray,
});

export const LinkSolutionToIncidentInput = z.object({
  incident_id: z
    .number()
    .int()
    .positive()
    .describe(
      'SWSD incident reference. Accepts either the internal id (>=7 digits, e.g. 180457930) or the human-facing number (<=6 digits, e.g. 60310). The handler auto-detects via digit count.',
    ),
  solution_id: z
    .number()
    .int()
    .positive()
    .describe(
      'SWSD solution reference. Accepts either the internal id (>=7 digits) ' +
        'or the human-facing number (<=4 digits). Use swsd_search_solutions to find one. ' +
        'The handler auto-detects via digit count.',
    ),
});

export const AssignIncidentInput = z.object({
  id: z
    .number()
    .int()
    .positive()
    .describe(
      'SWSD incident reference. Accepts either the internal id (>=7 digits, e.g. 180457930) or the human-facing number (<=6 digits, e.g. 60310). The handler auto-detects via digit count.',
    ),
  assignee_email: EmailInput.optional()
    .describe('Email of the agent to assign. Provide an assignee, a Group Assignment queue, or both.'),
  group_name: GroupName.optional().describe('Exact full queue name. Use an empty string to clear Group Assignment.'),
});

export const UpdateIncidentStateInput = z.object({
  id: z
    .number()
    .int()
    .positive()
    .describe(
      'SWSD incident reference. Accepts either the internal id (>=7 digits, e.g. 180457930) or the human-facing number (<=6 digits, e.g. 60310). The handler auto-detects via digit count.',
    ),
  state: z
    .string()
    .min(1)
    .max(MAX_LABEL_CHARS)
    .describe('New state name. Must match a valid SWSD state for this tenant — common values: "New - Unassigned", "Assigned", "In Progress", "Awaiting Input", "Resolved", "Closed". Use swsd_get_incident to see the current state.'),
});

export type ListIncidentsInput = z.infer<typeof ListIncidentsInput>;
export type GetIncidentInput = z.infer<typeof GetIncidentInput>;
export type CreateIncidentInput = z.infer<typeof CreateIncidentInput>;
export type UpdateIncidentInput = z.infer<typeof UpdateIncidentInput>;
export type AssignIncidentInput = z.infer<typeof AssignIncidentInput>;
export type UpdateIncidentStateInput = z.infer<typeof UpdateIncidentStateInput>;
export type LinkSolutionToIncidentInput = z.infer<typeof LinkSolutionToIncidentInput>;
