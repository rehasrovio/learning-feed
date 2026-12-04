import { idSchema } from '@learning-feed/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { newId, timestampMsOfId } from './ids.js';

/** Largest time a UUIDv7 can hold: 48 bits of milliseconds. */
const MAX_UUIDV7_MS = 2 ** 48 - 1;

function fixedSources(nowMs: number, randomByte: number) {
  return { nowMs: () => nowMs, fillRandom: (bytes: Uint8Array) => bytes.fill(randomByte) };
}

describe('newId', () => {
  it('produces a version 7, RFC 9562 variant UUID that the shared id schema accepts', () => {
    const id = newId();

    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(idSchema.safeParse(id).success).toBe(true);
  });

  it('encodes the creation time in the first 48 bits', () => {
    const createdAtMs = Date.UTC(2026, 11, 4, 7, 30);

    expect(timestampMsOfId(newId(fixedSources(createdAtMs, 0xab)))).toBe(createdAtMs);
  });

  it('keeps the version and variant bits whatever the random bytes are', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_UUIDV7_MS }), fc.nat(255), (nowMs, byte) => {
        const id = newId(fixedSources(nowMs, byte));
        expect(id[14]).toBe('7');
        expect(['8', '9', 'a', 'b']).toContain(id[19]);
        expect(timestampMsOfId(id)).toBe(nowMs);
      }),
    );
  });

  it('sorts later ids after earlier ones', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_UUIDV7_MS - 1 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        (earlierMs, gapMs) => {
          const laterMs = Math.min(earlierMs + gapMs, MAX_UUIDV7_MS);
          const earlier = newId(fixedSources(earlierMs, 0xff));
          const later = newId(fixedSources(laterMs, 0x00));
          expect(earlier < later).toBe(true);
        },
      ),
    );
  });

  it('does not repeat across many calls', () => {
    const ids = new Set(Array.from({ length: 10_000 }, () => newId()));

    expect(ids.size).toBe(10_000);
  });
});
