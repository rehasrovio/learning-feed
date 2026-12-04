import { describe, expect, it } from 'vitest';
import { TextEncoder } from 'node:util';
import { ENCODING_SNIFF_BYTES, charsetOf, decodeText } from './text-decoding.js';

/** "Café" in ISO-8859-1 / Windows-1252: é is the single byte 0xE9, invalid on its own in UTF-8. */
function latin1(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

const utf8 = (text: string) => new TextEncoder().encode(text);

describe('charsetOf', () => {
  it.each([
    ['text/xml; charset=ISO-8859-1', 'ISO-8859-1'],
    ['application/rss+xml;charset="windows-1252"', 'windows-1252'],
    ['text/html; Charset=utf-8; boundary=x', 'utf-8'],
  ])('reads the charset of %s', (header, charset) => {
    expect(charsetOf(header)).toBe(charset);
  });

  it.each([null, undefined, 'text/xml', ''])('finds none in %j', (header) => {
    expect(charsetOf(header)).toBeNull();
  });
});

describe('decodeText', () => {
  it('reads UTF-8 when nothing names an encoding', () => {
    expect(decodeText(utf8('<rss><title>Café</title></rss>'), 'application/rss+xml')).toBe(
      '<rss><title>Café</title></rss>',
    );
  });

  it('uses the Content-Type charset', () => {
    expect(decodeText(latin1('<title>Café</title>'), 'text/xml; charset=ISO-8859-1')).toBe(
      '<title>Café</title>',
    );
  });

  it('uses the XML declaration when the header names no charset', () => {
    const body = '<?xml version="1.0" encoding="windows-1252"?><rss><title>Café</title></rss>';

    expect(decodeText(latin1(body), 'application/rss+xml')).toBe(body);
  });

  it('uses an HTML meta charset near the top of a page', () => {
    const body = '<html><head><meta charset="iso-8859-1"><title>Café</title></head></html>';

    expect(decodeText(latin1(body), 'text/html')).toBe(body);
  });

  it('prefers the header over the document’s own declaration', () => {
    const body = '<?xml version="1.0" encoding="utf-8"?><title>Café</title>';

    expect(decodeText(latin1(body), 'text/xml; charset=iso-8859-1')).toBe(body);
  });

  it('lets a byte order mark outrank every label', () => {
    const body = Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8('<title>Café</title>')]);

    expect(decodeText(body, 'text/xml; charset=iso-8859-1')).toBe('<title>Café</title>');
  });

  it('reads UTF-16 with its byte order mark', () => {
    const units = Array.from('<feed/>', (character) => character.charCodeAt(0)).flatMap((code) => [
      code,
      0,
    ]);

    expect(decodeText(Uint8Array.from([0xff, 0xfe, ...units]), null)).toBe('<feed/>');
  });

  it('passes over an encoding it does not know and falls back to UTF-8', () => {
    expect(decodeText(utf8('<title>Café</title>'), 'text/xml; charset=x-made-up')).toBe(
      '<title>Café</title>',
    );
  });

  it('ignores a declaration beyond the sniffed bytes', () => {
    const body = `${' '.repeat(ENCODING_SNIFF_BYTES)}<meta charset="iso-8859-1">é`;

    expect(decodeText(utf8(body), 'text/html')).toBe(body);
  });

  it('replaces bytes that are invalid in the chosen encoding instead of failing', () => {
    expect(decodeText(latin1('Café'), null)).toBe('Caf�');
  });
});
