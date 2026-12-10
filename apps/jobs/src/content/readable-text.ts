import { DomUtils, ElementType, parseDocument } from 'htmlparser2';

type Document = ReturnType<typeof parseDocument>;
type Node = Document['children'][number];
type Element = ReturnType<typeof DomUtils.getElementsByTagName>[number];

/**
 * Least readable text a page must give to ground a draft. A paywall stub, a cookie wall
 * or an empty shell rendered by JavaScript gives less; a real article gives far more.
 */
export const READABLE_TEXT_MIN_CHARS = 500;

/** Most text kept from one page: a long article, without keeping whole books. */
export const READABLE_TEXT_MAX_CHARS = 200_000;

const TITLE_MAX_CHARS = 300;

/** Elements whose text is never the article's own prose. */
const SKIPPED_ELEMENTS = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'nav',
  'header',
  'footer',
  'aside',
  'form',
  'button',
  'iframe',
]);

/** Elements that end a run of prose, so their text is joined with a space. */
function isElement(node: Node): node is Element {
  return ElementType.isTag(node);
}

export type ReadableResult =
  | { readonly ok: true; readonly title: string | null; readonly text: string }
  | { readonly ok: false; readonly reason: 'not_html' | 'too_little_text' };

function textOf(nodes: readonly Node[]): string {
  const parts: string[] = [];
  const visit = (children: readonly Node[]): void => {
    for (const node of children) {
      if (node.type === ElementType.Text) {
        parts.push(node.data);
      } else if (isElement(node)) {
        if (SKIPPED_ELEMENTS.has(node.name)) continue;
        parts.push(' ');
        visit(node.children);
        parts.push(' ');
      }
    }
  };
  visit(nodes);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/** True when the body is not an HTML page: PDF bytes, JSON, plain text without tags. */
function looksLikeHtml(body: string): boolean {
  const start = body.trimStart().slice(0, 1_000).toLowerCase();
  if (start.startsWith('%pdf') || start.startsWith('{') || start.startsWith('[')) return false;
  return start.includes('<html') || start.includes('<!doctype html') || start.includes('<body');
}

/**
 * The readable text of a web page for grounding a draft: the `<article>` if there is one,
 * else `<main>`, else `<body>`, without navigation, headers, footers, forms and scripts.
 * Whitespace is collapsed; the text is cut to `READABLE_TEXT_MAX_CHARS`. A page that is
 * not HTML, or gives under `READABLE_TEXT_MIN_CHARS`, is refused with the reason.
 */
export function readableText(body: string): ReadableResult {
  if (!looksLikeHtml(body)) return { ok: false, reason: 'not_html' };
  const document = parseDocument(body);
  const [article] = DomUtils.getElementsByTagName('article', document.children, true, 1);
  const [main] = DomUtils.getElementsByTagName('main', document.children, true, 1);
  const [pageBody] = DomUtils.getElementsByTagName('body', document.children, true, 1);
  const root = article ?? main ?? pageBody;
  const text = textOf(root === undefined ? document.children : root.children).slice(
    0,
    READABLE_TEXT_MAX_CHARS,
  );
  if (text.length < READABLE_TEXT_MIN_CHARS) return { ok: false, reason: 'too_little_text' };

  const [titleElement] = DomUtils.getElementsByTagName('title', document.children, true, 1);
  const title = titleElement === undefined ? '' : textOf(titleElement.children);
  return { ok: true, title: title === '' ? null : title.slice(0, TITLE_MAX_CHARS), text };
}
