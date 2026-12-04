import { z } from 'zod';

/**
 * Body of `GET /me`: who the current session belongs to. The web app calls it
 * on start to decide whether it has to send the user through Google sign-in.
 */
export const meResponseSchema = z.object({
  email: z.email(),
});

export type MeResponse = z.infer<typeof meResponseSchema>;
