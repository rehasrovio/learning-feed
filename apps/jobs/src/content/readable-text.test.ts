import { describe, expect, it } from 'vitest';
import { READABLE_TEXT_MAX_CHARS, READABLE_TEXT_MIN_CHARS, readableText } from './readable-text.js';

const PROSE =
  'Earth has seasons because its axis is tilted relative to its orbit around the Sun. ' +
  'When the northern hemisphere leans towards the Sun it receives more direct light. ';

/** An HTML page whose article holds `repeats` copies of the prose. */
function page(repeats: number, extra = ''): string {
  return `<!doctype html><html><head><title>What causes the seasons?</title></head><body>
    <nav>Home | Topics | Sign in</nav>
    <header><h1>Space Place</h1></header>
    <article><h2>Seasons</h2><p>${PROSE.repeat(repeats)}</p>${extra}</article>
    <footer>Copyright and cookie notices</footer>
    <script>trackEverything()</script>
  </body></html>`;
}

describe('readableText', () => {
  it('keeps the article and drops navigation, header, footer and scripts', () => {
    const result = readableText(page(5));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.title).toBe('What causes the seasons?');
    expect(result.text).toContain('Earth has seasons because its axis is tilted');
    expect(result.text).not.toMatch(/Sign in|Copyright|trackEverything|Space Place/);
  });

  it('falls back to the body when there is no article or main element', () => {
    const html = `<html><body><p>${PROSE.repeat(5)}</p></body></html>`;

    expect(readableText(html)).toMatchObject({ ok: true, title: null });
  });

  it('refuses a paywall stub with too little text', () => {
    const html = '<html><body><article><p>Subscribe to keep reading.</p></article></body></html>';

    expect(readableText(html)).toEqual({ ok: false, reason: 'too_little_text' });
    expect(PROSE.repeat(5).length).toBeGreaterThan(READABLE_TEXT_MIN_CHARS);
  });

  it.each([
    ['a PDF', '%PDF-1.7 binary content'],
    ['JSON', '{"seasons": "tilt"}'],
    ['plain text', 'Just some words with no markup at all.'],
  ])('refuses %s as not HTML', (_kind, body) => {
    expect(readableText(body)).toEqual({ ok: false, reason: 'not_html' });
  });

  it('cuts a huge page to the maximum length', () => {
    const result = readableText(page(5_000));

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.text.length).toBe(READABLE_TEXT_MAX_CHARS);
  });
});
