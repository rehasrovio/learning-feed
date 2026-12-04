/**
 * Whether `candidate` is the one email allowed to use the app. Email addresses
 * are compared case-insensitively, as Google treats them.
 *
 * @param allowedEmail Already lower-cased by the config loader.
 */
export function isAllowedEmail(candidate: unknown, allowedEmail: string): boolean {
  if (typeof candidate !== 'string') return false;
  return candidate.trim().toLowerCase() === allowedEmail;
}
