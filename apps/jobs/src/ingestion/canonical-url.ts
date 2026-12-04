/**
 * Query parameters that only say where a click came from, never what the page is.
 * Matched case-insensitively; `utm_*` covers every Google Analytics campaign tag.
 */
const TRACKING_PARAMETER_PREFIXES = ['utm_'];
const TRACKING_PARAMETERS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  '_hsenc',
  '_hsmi',
]);

function isTrackingParameter(name: string): boolean {
  const lowerName = name.toLowerCase();
  return (
    TRACKING_PARAMETERS.has(lowerName) ||
    TRACKING_PARAMETER_PREFIXES.some((prefix) => lowerName.startsWith(prefix))
  );
}

/**
 * The form of a URL used to recognise the same page reached by different links: the
 * scheme and host lower-cased and the default port dropped (both by the URL parser), the
 * fragment removed, tracking parameters removed and the remaining parameters sorted.
 *
 * Deliberately conservative: `http` and `https`, `www.` and bare hosts, and trailing
 * slashes are kept apart, because some sites serve different pages for them.
 * Throws `TypeError` for a string that is not an absolute URL.
 */
export function canonicalUrl(url: string): string {
  const parsed = new URL(url);
  parsed.hash = '';

  const kept = [...parsed.searchParams].filter(([name]) => !isTrackingParameter(name));
  kept.sort(([nameA, valueA], [nameB, valueB]) =>
    nameA === nameB ? compare(valueA, valueB) : compare(nameA, nameB),
  );
  parsed.search = new URLSearchParams(kept).toString();

  return parsed.href;
}

/** Code-unit order, so sorting never depends on the machine's locale. */
function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
