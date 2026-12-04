import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStore, readJson, writeJson } from './storage.js';

const pointSchema = z.object({ x: z.number(), y: z.number() });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('readJson', () => {
  it('returns null when nothing is stored', () => {
    expect(readJson(createMemoryStore(), 'point', pointSchema)).toBeNull();
  });

  it('returns a stored value that matches the schema', () => {
    const store = createMemoryStore();
    writeJson(store, 'point', { x: 1, y: 2 });

    expect(readJson(store, 'point', pointSchema)).toEqual({ x: 1, y: 2 });
  });

  it('moves a value that fails the schema aside instead of dropping it', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = createMemoryStore({ point: '{"x":"one"}' });

    expect(readJson(store, 'point', pointSchema)).toBeNull();
    expect(store.read('point')).toBeNull();
    expect(store.read('point.invalid')).toBe('{"x":"one"}');
  });

  it('treats text that is not JSON as invalid', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = createMemoryStore({ point: 'not json' });

    expect(readJson(store, 'point', pointSchema)).toBeNull();
    expect(store.read('point.invalid')).toBe('not json');
  });
});
