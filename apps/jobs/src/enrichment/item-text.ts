import type { RawPayload } from '@learning-feed/shared';
import { DomUtils, ElementType, parseDocument } from 'htmlparser2';
import { z } from 'zod';

type Document = ReturnType<typeof parseDocument>;
type Node = Document['children'][number];
type Element = ReturnType<typeof DomUtils.getElementsByTagName>[number];

/**
 * Longest text taken from an item, in characters. A summary needs the opening of a
 * piece, not all of it; this bounds what is sent to the model and kept in memory.
 */
export const ITEM_TEXT_MAX_CHARS = 4_000;

/** What enrichment reads from an item's raw payload. */
export interface ItemText {
  /** The feed's own description or content as plain text, or `null` when it has none. */
  readonly text: string | null;
  /** Category labels the feed gave the entry (RSS `<category>`, Atom `term`), as written. */
  readonly categories: readonly string[];
}

function isElement(node: Node): node is Element {
  return ElementType.isTag(node);
}

/** Elements whose text is never prose. */
const NON_TEXT_ELEMENTS = new Set(['script', 'style', 'noscript', 'template', 'svg']);

/**
 * Plain text of an HTML fragment: tags removed, entities decoded, whitespace collapsed.
 * A space goes at every element boundary so `<p>a</p><p>b</p>` reads "a b", not "ab".
 */
export function htmlToText(html: string): string {
  const parts: string[] = [];
  const visit = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      if (node.type === ElementType.Text) {
        parts.push(node.data);
      } else if (isElement(node)) {
        if (NON_TEXT_ELEMENTS.has(node.name)) continue;
        parts.push(' ');
        visit(node.children);
        parts.push(' ');
      } else if (node.type === ElementType.CDATA) {
        visit(node.children);
      }
    }
  };
  visit(parseDocument(html).children);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function cut(text: string): string | null {
  const trimmed = text.slice(0, ITEM_TEXT_MAX_CHARS).trim();
  return trimmed === '' ? null : trimmed;
}

function childElements(parent: Element, name: string): Element[] {
  return parent.children.filter(isElement).filter((child) => child.name === name);
}

/** Text of the first child called `name`, read as HTML (feeds escape or wrap it in CDATA). */
function firstChildAsText(parent: Element, names: readonly string[]): string | null {
  for (const name of names) {
    const child = childElements(parent, name)[0];
    if (child === undefined) continue;
    const text = cut(htmlToText(DomUtils.textContent(child)));
    if (text !== null) return text;
  }
  return null;
}

function xmlItemText(body: string): ItemText {
  const document = parseDocument(body, { xmlMode: true });
  const entry = document.children.find(isElement);
  if (entry === undefined) return { text: null, categories: [] };

  const mediaGroup = childElements(entry, 'media:group')[0];
  const text =
    firstChildAsText(entry, ['description', 'summary', 'content:encoded', 'content']) ??
    (mediaGroup === undefined ? null : firstChildAsText(mediaGroup, ['media:description']));
  const categories = childElements(entry, 'category')
    .map((category) => category.attribs['term'] ?? DomUtils.textContent(category))
    .map((label) => label.trim())
    .filter((label) => label !== '');
  return { text, categories };
}

/** The one field read from a Hacker News item: the post's own text (Ask HN and the like). */
const hackerNewsTextSchema = z.object({ text: z.string().optional() });

function jsonItemText(body: string): ItemText {
  let json: unknown;
  try {
    json = JSON.parse(body) as unknown;
  } catch {
    // Ingestion only stores JSON it parsed, so this is not expected; there is just no text.
    return { text: null, categories: [] };
  }
  const parsed = hackerNewsTextSchema.safeParse(json);
  const html = parsed.success ? parsed.data.text : undefined;
  return { text: html === undefined ? null : cut(htmlToText(html)), categories: [] };
}

/**
 * Reads the text and categories of a stored item from its raw payload, the entry exactly
 * as the source sent it (AGENTS.md §16). RSS: `description`, then `content:encoded`;
 * Atom: `summary`, then `content`; YouTube: the video's `media:description`; Hacker News:
 * the post's `text`. Never throws; a payload it cannot read gives no text.
 */
export function readItemText(rawPayload: RawPayload): ItemText {
  return rawPayload.format === 'xml' ? xmlItemText(rawPayload.body) : jsonItemText(rawPayload.body);
}
