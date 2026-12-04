import { z } from 'zod';

/**
 * Body of the API's liveness check. The web app parses it with the same schema,
 * so the two sides cannot drift apart.
 */
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** How the readiness check found the database: answered, failed, or too slow to answer. */
export const databaseCheckSchema = z.enum(['ok', 'failed', 'timed_out']);

/**
 * Body of the API's readiness check (`GET /ready`). `ready` means the API can serve data
 * routes right now: the database answered a trivial query in time. The answer names no
 * error detail; the reason is only logged.
 */
export const readinessResponseSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  checks: z.object({ database: databaseCheckSchema }),
});

export type DatabaseCheck = z.infer<typeof databaseCheckSchema>;
export type ReadinessResponse = z.infer<typeof readinessResponseSchema>;
