/**
 * Whether `candidate` may use the app. With an allowed email, only that one may, compared
 * case-insensitively as Google treats addresses; with `null` (open sign-in, LF-61), any
 * non-empty email may. Sign-in separately requires Google to have verified it.
 *
 * @param allowedEmail Already lower-cased by the config loader, or `null` for open sign-in.
 */
export function isAllowedEmail(candidate: unknown, allowedEmail: string | null): boolean {
  if (typeof candidate !== 'string') return false;
  const email = candidate.trim().toLowerCase();
  if (allowedEmail === null) return email.includes('@');
  return email === allowedEmail;
}
