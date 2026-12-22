import { z } from 'zod';
import { utcTimestampSchema } from '../common/primitives.js';

/**
 * Sign-in for the phone app (LF-83, decision 0008). The phone signs in with Google or Apple
 * itself and sends the ID token it got; the server verifies it and answers with a session
 * token, which the app keeps in the device's secure storage and sends as
 * `Authorization: Bearer <token>`.
 */

export const IDENTITY_PROVIDERS = ['google', 'apple'] as const;
export const identityProviderSchema = z.enum(IDENTITY_PROVIDERS);
export type IdentityProvider = z.infer<typeof identityProviderSchema>;

/** Google's and Apple's ID tokens are one to two thousand characters. */
export const ID_TOKEN_MAX_CHARS = 8192;

/** `POST /session` body. */
export const createNativeSessionRequestSchema = z.strictObject({
  provider: identityProviderSchema,
  idToken: z.string().min(1).max(ID_TOKEN_MAX_CHARS),
});
export type CreateNativeSessionRequest = z.infer<typeof createNativeSessionRequestSchema>;

/** `POST /session` and `POST /session/refresh` response. */
export const nativeSessionResponseSchema = z.object({
  token: z.string().min(1),
  expiresAt: utcTimestampSchema,
});
export type NativeSessionResponse = z.infer<typeof nativeSessionResponseSchema>;
