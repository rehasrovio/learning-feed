import { DomUtils, ElementType, parseDocument } from 'htmlparser2';

type ParsedDocument = ReturnType<typeof parseDocument>;
type ParsedNode = ParsedDocument['children'][number];
type ParsedElement = ReturnType<typeof DomUtils.getElementsByTagName>[number];

/** What a feed says about itself; `title` is `null` when it has none. */
export interface FeedSummary {
  readonly title: string | null;
}

function isElement(node: ParsedNode): node is ParsedElement {
  return ElementType.isTag(node);
}

function childElement(parent: ParsedElement, name: string): ParsedElement | undefined {
  return parent.children.filter(isElement).find((child) => child.name === name);
}

function textOf(element: ParsedElement | undefined): string | null {
  if (element === undefined) return null;
  const text = DomUtils.textContent(element).replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
}

/**
 * Reads `body` as an RSS 2.0, RSS 1.0 (RDF) or Atom document, the formats the ingestion
 * job parses (LF-3). Returns `null` when it is none of them, for example an HTML page.
 */
export function readFeed(body: string): FeedSummary | null {
  const root = parseDocument(body, { xmlMode: true }).children.find(isElement);
  switch (root?.name) {
    case 'rss':
    case 'rdf:RDF': {
      const channel = childElement(root, 'channel');
      return { title: textOf(channel === undefined ? undefined : childElement(channel, 'title')) };
    }
    case 'feed':
      return { title: textOf(childElement(root, 'title')) };
    default:
      return null;
  }
}

/** Link types that announce an RSS or Atom feed (the "feed autodiscovery" convention). */
const FEED_LINK_TYPES: ReadonlySet<string> = new Set([
  'application/rss+xml',
  'application/atom+xml',
]);

function relTokens(element: ParsedElement): string[] {
  return (element.attribs['rel'] ?? '').toLowerCase().split(/\s+/);
}

function resolveHttpUrl(href: string | undefined, baseUrl: string): string | null {
  if (href === undefined || href.trim() === '') return null;
  try {
    const url = new URL(href.trim(), baseUrl);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Feed URLs an HTML page announces with `<link rel="alternate" type="application/rss+xml"
 * href="…">` (or Atom), resolved against the page's URL, in page order, without repeats.
 */
export function findFeedLinks(html: string, pageUrl: string): string[] {
  const links = DomUtils.getElementsByTagName('link', parseDocument(html).children);
  const found: string[] = [];
  for (const link of links) {
    const type = (link.attribs['type'] ?? '').trim().toLowerCase();
    if (!relTokens(link).includes('alternate') || !FEED_LINK_TYPES.has(type)) continue;
    const url = resolveHttpUrl(link.attribs['href'], pageUrl);
    if (url !== null && !found.includes(url)) found.push(url);
  }
  return found;
}

/** A YouTube channel id: `UC` and 22 more characters from the URL-safe base64 alphabet. */
const CHANNEL_ID_PATTERN = /^UC[\w-]{22}$/;

export function isYouTubeChannelId(value: string): boolean {
  return CHANNEL_ID_PATTERN.test(value);
}

/**
 * The channel id on a YouTube channel page (`/@handle`, `/c/…`, `/user/…`): from its
 * canonical link `https://www.youtube.com/channel/UC…`, or else from the
 * `<meta itemprop="identifier">` it carries. `null` when the page has neither.
 */
export function findYouTubeChannelId(html: string): string | null {
  const nodes = parseDocument(html).children;
  for (const link of DomUtils.getElementsByTagName('link', nodes)) {
    if (!relTokens(link).includes('canonical')) continue;
    const match = /\/channel\/(UC[\w-]{22})(?:[/?#]|$)/.exec(link.attribs['href'] ?? '');
    if (match?.[1] !== undefined) return match[1];
  }
  for (const meta of DomUtils.getElementsByTagName('meta', nodes)) {
    const content = meta.attribs['content'] ?? '';
    if (meta.attribs['itemprop'] === 'identifier' && isYouTubeChannelId(content)) return content;
  }
  return null;
}
