import { z } from 'zod';
import { MAX_PAGE } from './limits.js';

export const PaginationParams = z.object({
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
    .describe('Requested results per page (1-100).'),
});

export type PaginationParams = z.infer<typeof PaginationParams>;
