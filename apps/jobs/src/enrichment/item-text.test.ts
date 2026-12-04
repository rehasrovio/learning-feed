import { describe, expect, it } from 'vitest';
import { htmlToText, ITEM_TEXT_MAX_CHARS, readItemText } from './item-text.js';

describe('htmlToText', () => {
  it('removes tags and scripts, decodes entities and separates blocks', () => {
    expect(htmlToText('<p>Bounded &amp; fast.</p><p>Second<script>alert(1)</script></p>')).toBe(
      'Bounded & fast. Second',
    );
  });
});

describe('readItemText', () => {
  it('reads an RSS description wrapped in CDATA, and its categories', () => {
    const body = `<item>
      <title>Queues</title>
      <category>Distributed Systems</category>
      <category><![CDATA[queues]]></category>
      <description><![CDATA[<p>Backpressure beat bigger queues. Here is how &amp; why.</p>]]></description>
    </item>`;

    expect(readItemText({ format: 'xml', body })).toEqual({
      text: 'Backpressure beat bigger queues. Here is how & why.',
      categories: ['Distributed Systems', 'queues'],
    });
  });

  it('reads escaped HTML in content:encoded when there is no description', () => {
    const body =
      '<item><title>A</title><content:encoded>&lt;p&gt;The whole post.&lt;/p&gt;</content:encoded></item>';

    expect(readItemText({ format: 'xml', body }).text).toBe('The whole post.');
  });

  it('reads an Atom summary and category terms', () => {
    const body = `<entry><title>Paper</title><category term="machine learning"/>
      <summary>We measure how far small models get &amp; where they stop.</summary></entry>`;

    expect(readItemText({ format: 'xml', body })).toEqual({
      text: 'We measure how far small models get & where they stop.',
      categories: ['machine learning'],
    });
  });

  it("reads a YouTube video's media description", () => {
    const body = `<entry><title>Talk</title><media:group>
      <media:title>Talk</media:title>
      <media:description>Twenty minutes on designing for failure.</media:description>
    </media:group></entry>`;

    expect(readItemText({ format: 'xml', body }).text).toBe(
      'Twenty minutes on designing for failure.',
    );
  });

  it('reads the text of a Hacker News post and nothing for a link post', () => {
    const askHn = JSON.stringify({ id: 1, type: 'story', text: 'I keep opening a feed.<p>Help?' });
    const link = JSON.stringify({ id: 2, type: 'story', url: 'https://example.com' });

    expect(readItemText({ format: 'json', body: askHn }).text).toBe('I keep opening a feed. Help?');
    expect(readItemText({ format: 'json', body: link })).toEqual({ text: null, categories: [] });
  });

  it('gives no text, rather than throwing, for an entry without any', () => {
    expect(readItemText({ format: 'xml', body: '<item><title>A</title></item>' })).toEqual({
      text: null,
      categories: [],
    });
    expect(readItemText({ format: 'json', body: 'not json' })).toEqual({
      text: null,
      categories: [],
    });
  });

  it('cuts very long text to a bounded length', () => {
    const body = `<item><description>${'word '.repeat(5_000)}</description></item>`;

    expect(readItemText({ format: 'xml', body }).text?.length).toBeLessThanOrEqual(
      ITEM_TEXT_MAX_CHARS,
    );
  });
});
