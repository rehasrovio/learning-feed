/** Postgres SQLSTATE for a unique constraint or unique index violation. */
const UNIQUE_VIOLATION = '23505';

/**
 * Whether `error` is Postgres refusing a row because it would break the named unique
 * constraint or index. Both drivers in use (`pg` on Neon, PGlite in tests) attach the
 * SQLSTATE as `code` and the name as `constraint`.
 *
 * Lets data access turn a race on a unique value into a domain error, rather than
 * checking first and inserting after (AGENTS.md §8).
 */
export function isUniqueViolation(error: unknown, constraintName: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  return (
    'code' in error &&
    error.code === UNIQUE_VIOLATION &&
    'constraint' in error &&
    error.constraint === constraintName
  );
}
