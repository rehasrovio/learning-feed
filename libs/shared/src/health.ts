import { z } from 'zod';

/**
 * Body of the API's liveness check. The web app parses it with the same schema,
 * so the two sides cannot drift apart.
 */
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
