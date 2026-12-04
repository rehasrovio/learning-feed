/**
 * Test-only helper: a copy of `record` without `key`, typed loosely so a test can hand a
 * schema an object that is missing a required field.
 */
export function withoutKey(record: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}
