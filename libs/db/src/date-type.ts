/**
 * Postgres type id of `date` (`SELECT oid FROM pg_type WHERE typname = 'date'`; fixed in
 * every Postgres release).
 */
export const POSTGRES_DATE_TYPE_ID = 1082;

/**
 * Keeps a `date` value as the `YYYY-MM-DD` text Postgres sends. Both drivers would
 * otherwise turn it into a JavaScript `Date` at local midnight, which shifts the calendar
 * day on any machine not running in UTC. A local day is a calendar concept, not an
 * instant (`localDateSchema` in libs/shared), so it stays text.
 */
export function keepDateText(value: string): string {
  return value;
}
