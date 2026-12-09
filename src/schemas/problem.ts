import { z } from 'zod';
import {
  EmailInput,
  MAX_FILTER_ITEMS,
  MAX_LABEL_CHARS,
  MAX_LONG_TEXT_CHARS,
  MAX_PAGE,
  MAX_QUERY_CHARS,
} from './limits.js';

const ProblemStateInput = z.string().max(MAX_LABEL_CHARS).optional()
  .describe('Problem state, such as Open, On Hold, Known Issue, or Closed. Raw forms On_Hold and Known_Issue are also accepted, regardless of case.');

export const ListProblemsInput = z.object({
  state: z
    .array(z.string().min(1).max(MAX_LABEL_CHARS))
    .max(MAX_FILTER_ITEMS)
    .optional()
    .describe('Match any listed problem state, such as On Hold or On_Hold. Spaces, underscores, and case are interchangeable.'),
  state_is_not: z
    .array(z.string().min(1).max(MAX_LABEL_CHARS))
    .max(MAX_FILTER_ITEMS)
    .optional()
    .describe('Exclude any listed problem state, such as Known Issue or Known_Issue. Spaces, underscores, and case are interchangeable.'),
  priority: z
    .array(z.string().min(1).max(MAX_LABEL_CHARS))
    .max(MAX_FILTER_ITEMS)
    .optional()
    .describe('Filter to problems matching ANY of these priorities (e.g. ["High", "Medium"]).'),
  assignee_email: EmailInput
    .optional()
    .describe('Filter to problems assigned to this email.'),
  requester_email: EmailInput
    .optional()
    .describe('Filter to problems requested by this email.'),
  query: z
    .string()
    .min(1)
    .max(MAX_QUERY_CHARS)
    .optional()
    .describe('Free-text search on name + description.'),
  per_page: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(25)
    .describe('Results per page (1-100). SWSD caps at 100.'),
  page: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE)
    .default(1)
    .describe('Page number (1-indexed).'),
});

export const GetProblemInput = z.object({
  id: z
    .number()
    .int()
    .positive()
    .describe(
      'SWSD problem reference. Accepts either the internal id (>=7 digits) or the human-facing number (<=6 digits). The handler auto-detects via digit count.',
    ),
  detail_level: z
    .enum(['short', 'long'])
    .default('short')
    .describe(
      'Use "long" for inline comments/audits/tasks/time_tracks. Default "short" is faster and cheaper.',
    ),
});

export const CreateProblemInput = z.object({
  state: ProblemStateInput,
  name: z
    .string()
    .min(1)
    .max(200)
    .describe('Problem title (required).'),
  description: z
    .string()
    .max(MAX_LONG_TEXT_CHARS)
    .optional()
    .describe('Description (HTML or plain text).'),
  priority: z
    .string()
    .max(MAX_LABEL_CHARS)
    .optional()
    .describe('Priority name (e.g. High, Medium, Low). Tenant-specific values.'),
  category: z
    .string()
    .max(MAX_LABEL_CHARS)
    .optional()
    .describe('Category name (must match an existing SWSD category — see swsd_list_categories).'),
  subcategory: z
    .string()
    .max(MAX_LABEL_CHARS)
    .optional()
    .describe('Subcategory name (nested under category).'),
  assignee_email: EmailInput
    .optional()
    .describe('Email of the agent to assign the problem to.'),
  requester_email: EmailInput
    .optional()
    .describe('Email of the user the problem is for. Defaults to the token owner if omitted.'),
});

export const UpdateProblemInput = z.object({
  id: GetProblemInput.shape.id,
  name: z.string().min(1).max(MAX_LABEL_CHARS).optional().describe('New problem title.'),
  description: z.string().max(MAX_LONG_TEXT_CHARS).optional().describe('New description (replaces existing).'),
  priority: z.string().max(MAX_LABEL_CHARS).optional().describe('New priority name.'),
  category: z.string().max(MAX_LABEL_CHARS).optional().describe('New category name (see swsd_list_categories).'),
  subcategory: z.string().max(MAX_LABEL_CHARS).optional().describe('New subcategory name.'),
  assignee_email: EmailInput.optional().describe('Email of the agent to assign the problem to.'),
  requester_email: EmailInput.optional().describe('Email of the user the problem is for.'),
  state: ProblemStateInput,
  root_cause: z.string().max(MAX_LONG_TEXT_CHARS).optional().describe('New root-cause analysis (replaces existing).'),
  symptoms: z.string().max(MAX_LONG_TEXT_CHARS).optional().describe('New symptoms (replaces existing).'),
  workaround: z.string().max(MAX_LONG_TEXT_CHARS).optional().describe('New workaround (replaces existing).'),
});

export type ListProblemsInputT = z.infer<typeof ListProblemsInput>;
export type GetProblemInputT = z.infer<typeof GetProblemInput>;
export type CreateProblemInputT = z.infer<typeof CreateProblemInput>;
export type UpdateProblemInputT = z.infer<typeof UpdateProblemInput>;
