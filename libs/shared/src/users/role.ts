import { z } from 'zod';

/**
 * What a signed-in person may do. Every user is a `reader`; an `editor` can also reach
 * the Content Studio routes under `/v1/studio` (drafts, reviews, publishing). Checked on
 * the server for every studio request; the web app only uses it to show or hide links.
 */
export const USER_ROLES = ['reader', 'editor'] as const;
export const userRoleSchema = z.enum(USER_ROLES);
export type UserRole = z.infer<typeof userRoleSchema>;

/** Body of `GET /v1/me`: the caller's account as the data routes see it. */
export const currentUserResponseSchema = z.object({
  email: z.email(),
  role: userRoleSchema,
});
export type CurrentUserResponse = z.infer<typeof currentUserResponseSchema>;
