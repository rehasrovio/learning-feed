import { webcrypto } from 'node:crypto';

/** Bytes in a UUID. */
const UUID_BYTES = 16;
/** Bytes of a UUIDv7 that hold the Unix time in milliseconds (48 bits, big-endian). */
const TIMESTAMP_BYTES = 6;
const BYTE_VALUES = 256;

export interface IdSources {
  /** Milliseconds since the Unix epoch. */
  readonly nowMs: () => number;
  /** Fills the array with random bytes. */
  readonly fillRandom: (bytes: Uint8Array) => void;
}

const defaultSources: IdSources = {
  nowMs: () => Date.now(),
  fillRandom: (bytes) => webcrypto.getRandomValues(bytes),
};

/**
 * A new record identifier: a UUIDv7 (RFC 9562 §5.7). The first 48 bits are the
 * creation time in milliseconds, so ids sort roughly by age and index well; the
 * remaining 74 bits are random, so ids stay non-guessable (AGENTS.md §9).
 *
 * Generated here rather than by the database so the schema does not depend on a
 * Postgres version that has `uuidv7()`.
 */
export function newId(sources: IdSources = defaultSources): string {
  const bytes = new Uint8Array(UUID_BYTES);
  sources.fillRandom(bytes);

  let remainingMs = Math.floor(sources.nowMs());
  for (let index = TIMESTAMP_BYTES - 1; index >= 0; index -= 1) {
    bytes[index] = remainingMs % BYTE_VALUES;
    remainingMs = Math.floor(remainingMs / BYTE_VALUES);
  }

  // Version 7 in the high nibble of byte 6; variant 0b10 in the high bits of byte 8.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

/** The creation time encoded in a UUIDv7, in milliseconds since the Unix epoch. */
export function timestampMsOfId(id: string): number {
  const timestampHex = id.replaceAll('-', '').slice(0, TIMESTAMP_BYTES * 2);
  return Number.parseInt(timestampHex, 16);
}
