import { TextDecoder } from 'node:util';

/**
 * Turning a fetched body into text in the encoding it was written in. Feeds and pages
 * still come in older encodings (ISO-8859-1, Windows-1252, Shift_JIS …); reading them all
 * as UTF-8 turns every accented letter in a title into "�".
 */

/**
 * How far into the body an encoding declaration is looked for. The HTML standard's
 * prescan reads the first 1024 bytes for `<meta charset>`
 * (https://html.spec.whatwg.org/multipage/parsing.html#prescan-a-byte-stream-to-determine-its-encoding),
 * and an XML declaration must be the very first thing in the document.
 */
export const ENCODING_SNIFF_BYTES = 1024;

/** Used when nothing names an encoding: the default for XML and for the web today. */
export const DEFAULT_TEXT_ENCODING = 'utf-8';

/** An encoding label: letters, digits and the punctuation the WHATWG labels use. */
const LABEL = '([A-Za-z0-9._:-]+)';
const CHARSET_PARAMETER = new RegExp(`;\\s*charset\\s*=\\s*["']?${LABEL}`, 'i');
const XML_DECLARATION = new RegExp(`^\\s*<\\?xml[^>]*?\\bencoding\\s*=\\s*["']${LABEL}["']`);
const HTML_META_CHARSET = new RegExp(`<meta[^>]+?charset\\s*=\\s*["']?${LABEL}`, 'i');

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
const UTF16LE_BOM = [0xff, 0xfe] as const;
const UTF16BE_BOM = [0xfe, 0xff] as const;

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((byte, index) => bytes[index] === byte);
}

/** The encoding a byte order mark announces; a BOM outranks any label (WHATWG "decode"). */
function bomEncoding(bytes: Uint8Array): string | null {
  if (startsWith(bytes, UTF8_BOM)) return 'utf-8';
  if (startsWith(bytes, UTF16LE_BOM)) return 'utf-16le';
  if (startsWith(bytes, UTF16BE_BOM)) return 'utf-16be';
  return null;
}

/** The `charset` parameter of a `Content-Type` header, or `null` when it has none. */
export function charsetOf(contentType: string | null | undefined): string | null {
  return contentType?.match(CHARSET_PARAMETER)?.[1] ?? null;
}

/**
 * The encoding the document names itself: its XML declaration
 * (`<?xml version="1.0" encoding="ISO-8859-1"?>`) or else an HTML `<meta charset>`.
 * Read as Latin-1, which maps every byte to one character, so the ASCII of the
 * declaration reads the same whatever the real encoding is.
 */
function declaredEncoding(bytes: Uint8Array): string | null {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, ENCODING_SNIFF_BYTES));
  return XML_DECLARATION.exec(head)?.[1] ?? HTML_META_CHARSET.exec(head)?.[1] ?? null;
}

/** A decoder for `label`, or `null` when the platform does not know that encoding. */
function decoderFor(label: string): TextDecoder | null {
  try {
    return new TextDecoder(label);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/**
 * Decodes a response body. The encoding comes from, in order: a byte order mark, the
 * `charset` of the `Content-Type` header, the document's own XML declaration or
 * `<meta charset>`, and otherwise UTF-8. An encoding the platform does not know is passed
 * over for the next one. Bytes that are invalid in the chosen encoding become U+FFFD.
 */
export function decodeText(bytes: Uint8Array, contentType: string | null | undefined): string {
  const labels = [bomEncoding(bytes), charsetOf(contentType), declaredEncoding(bytes)];
  for (const label of labels) {
    if (label === null) continue;
    const decoder = decoderFor(label);
    if (decoder !== null) return decoder.decode(bytes);
  }
  return new TextDecoder(DEFAULT_TEXT_ENCODING).decode(bytes);
}
