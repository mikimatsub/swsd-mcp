import { z } from 'zod';
import { ListIncidentsInput } from './incident.js';

/**
 * Input for swsd_list_my_incidents — same as ListIncidentsInput but without
 * `assignee_email` (the wrapper sets it from the authenticated user).
 *
 * Z's omit({ key: true }) is the canonical shape-removal in Zod v4.
 */
export const ListMyIncidentsInput = ListIncidentsInput.omit({
  assignee_email: true,
}).extend({
  role: z.enum(['assignee', 'requester']).default('assignee')
    .describe('assignee: tickets assigned to your verified personal group (server-side filter). requester: tickets requested by you (server-side filter).'),
});

export type ListMyIncidentsInput = z.infer<typeof ListMyIncidentsInput>;
