import { z } from 'zod';
import { MAX_QUERY_CHARS } from './limits.js';
import { PaginationParams } from './common.js';
import { DetailLevelInput } from './record.js';

export const ListAssetsInput = PaginationParams.strict().extend({
  detail_level: DetailLevelInput.optional(),
});

export const ListHardwareAssetsInput = ListAssetsInput.extend({
  query: z.string().max(MAX_QUERY_CHARS).optional()
    .describe('Search hardware fields for whole words. Include a trailing * for a prefix search.'),
});

export const GetAssetInput = z.object({
  id: z.number().int().positive().describe('SWSD internal id for the asset-like record.'),
  detail_level: DetailLevelInput,
});

export type ListAssetsInputT = z.infer<typeof ListAssetsInput>;
export type GetAssetInputT = z.infer<typeof GetAssetInput>;
