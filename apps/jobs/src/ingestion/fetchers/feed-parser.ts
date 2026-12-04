import type { ItemKind } from '@learning-feed/shared';
import { DomUtils, ElementType, parseDocument } from 'htmlparser2';
import { SourceFetchError } from '../../http/source-fetch-error.js';
import type { FeedEntry } from './fetcher.js';

type XmlDocument = ReturnType<typeof parseDocument>;
type XmlNode = XmlDocument['children'][number];
type XmlElement = ReturnType<typeof DomUtils.getElementsByTagName>[number];

/**
 * Parses an RSS 2.0, RSS 1.0 (RDF) or Atom document, YouTube's channel feed included,
 * into entries. Each entry's raw payload is the exact text of its `<item>` or `<entry>`
 * element as received, cut from the original string rather than re-serialised.
 *
 * Throws `SourceFetchError('invalid_feed')` when the document is not one of those formats.
 * Missing fields come back as `null`; deciding what is usable is `prepareItems`' job.
 */
export function parseFeed(xml: string, feedUrl: string, kind: ItemKind): FeedEntry[] {
  const document = parseDocument(xml, {
    xmlMode: true,
    withStartIndices: true,
    withEndIndices: true,
  });
  const root = document.children.find(isElement);
  const context: ParseContext = { xml, feedUrl, kind };

  switch (root?.name) {
    case 'rss':
    case 'rdf:RDF':
      return elementsNamed(root, 'item').map((item) => rssEntry(item, context));
    case 'feed':
      return childElements(root, 'entry').map((entry) => atomEntry(entry, context));
    default:
      throw new SourceFetchError(
        'invalid_feed',
        root === undefined
          ? 'Response is not XML'
          : `Expected an RSS or Atom document, got <${root.name}>`,
      );
  }
}

interface ParseContext {
  readonly xml: string;
  readonly feedUrl: string;
  readonly kind: ItemKind;
}

function rssEntry(item: XmlElement, context: ParseContext): FeedEntry {
  const guid = childText(item, 'guid');
  const link = childText(item, 'link') ?? (looksLikeHttpUrl(guid) ? guid : null);
  return {
    entryId: guid ?? item.attribs['rdf:about'] ?? null,
    url: resolveUrl(link, context.feedUrl),
    title: childText(item, 'title'),
    author: childText(item, 'dc:creator') ?? childText(item, 'author'),
    publishedAt: toUtcIso(childText(item, 'pubDate') ?? childText(item, 'dc:date')),
    text: childText(item, 'description') ?? childText(item, 'content:encoded'),
    kind: context.kind,
    durationSeconds: null,
    rawPayload: { format: 'xml', body: rawText(item, context.xml) },
  };
}

function atomEntry(entry: XmlElement, context: ParseContext): FeedEntry {
  const author = childElements(entry, 'author')[0];
  const mediaGroup = childElements(entry, 'media:group')[0];
  return {
    entryId: childText(entry, 'id'),
    url: resolveUrl(alternateLink(entry), context.feedUrl),
    title: childText(entry, 'title'),
    author: author === undefined ? null : childText(author, 'name'),
    publishedAt: toUtcIso(childText(entry, 'published') ?? childText(entry, 'updated')),
    text:
      childText(entry, 'summary') ??
      childText(entry, 'content') ??
      (mediaGroup === undefined ? null : childText(mediaGroup, 'media:description')),
    kind: context.kind,
    durationSeconds: null,
    rawPayload: { format: 'xml', body: rawText(entry, context.xml) },
  };
}

/** The entry's page: the `<link rel="alternate">`, or a `<link>` without `rel`. */
function alternateLink(entry: XmlElement): string | null {
  const links = childElements(entry, 'link');
  const alternate = links.find((link) => (link.attribs['rel'] ?? 'alternate') === 'alternate');
  return alternate?.attribs['href'] ?? null;
}

function isElement(node: XmlNode): node is XmlElement {
  return ElementType.isTag(node);
}

function childElements(parent: XmlElement, name: string): XmlElement[] {
  return parent.children.filter(isElement).filter((child) => child.name === name);
}

function elementsNamed(root: XmlElement, name: string): XmlElement[] {
  return DomUtils.findAll((element) => element.name === name, root.children);
}

/** Text of the first child element called `name`, trimmed; `null` if absent or blank. */
function childText(parent: XmlElement, name: string): string | null {
  const child = childElements(parent, name)[0];
  if (child === undefined) return null;
  const text = DomUtils.textContent(child).trim();
  return text === '' ? null : text;
}

function rawText(element: XmlElement, xml: string): string {
  if (element.startIndex === null || element.endIndex === null) {
    // htmlparser2 always sets both when asked to; this guards a library change.
    throw new SourceFetchError('unexpected', 'Parser did not report element positions');
  }
  return xml.slice(element.startIndex, element.endIndex + 1);
}

function looksLikeHttpUrl(value: string | null): value is string {
  return value !== null && /^https?:\/\//i.test(value);
}

/** Resolves a possibly relative link against the feed's own URL; `null` if unusable. */
function resolveUrl(link: string | null, feedUrl: string): string | null {
  if (link === null) return null;
  try {
    return new URL(link, feedUrl).href;
  } catch {
    return null;
  }
}

/** RFC 822 (RSS) and ISO 8601 (Atom) dates to ISO 8601 UTC; `null` if unparseable. */
function toUtcIso(value: string | null): string | null {
  if (value === null) return null;
  const epochMs = Date.parse(value);
  return Number.isNaN(epochMs) ? null : new Date(epochMs).toISOString();
}
