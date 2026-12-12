import type { z } from 'zod';

/**
 * Small synchronous key-value storage on the device. The browser implementation wraps
 * `localStorage`; tests use the in-memory one. Synchronous on purpose: everything stored
 * here is a few kilobytes and must be readable before the first paint, so today's batch
 * shows instantly.
 */
export interface KeyValueStore {
  read(key: string): string | null;
  write(key: string, value: string): void;
  remove(key: string): void;
  /** Forgets everything stored, as after deleting the account (LF-61). */
  clear(): void;
}

/** Suffix of the key that keeps a stored value that failed validation, for inspection. */
export const INVALID_VALUE_SUFFIX = '.invalid';

export function createMemoryStore(initial: Record<string, string> = {}): KeyValueStore {
  const values = new Map(Object.entries(initial));
  return {
    read: (key) => values.get(key) ?? null,
    write: (key, value) => {
      values.set(key, value);
    },
    remove: (key) => {
      values.delete(key);
    },
    clear: () => {
      values.clear();
    },
  };
}

/**
 * `localStorage`, or memory when the browser refuses it (private windows, blocked site
 * data). The app still works then; it just forgets everything when the tab closes.
 */
export function createBrowserStore(): KeyValueStore {
  try {
    const probeKey = 'lf.storage-probe';
    window.localStorage.setItem(probeKey, '1');
    window.localStorage.removeItem(probeKey);
  } catch (error) {
    console.warn('Device storage is unavailable; progress will not survive a reload.', error);
    return createMemoryStore();
  }
  return {
    read: (key) => window.localStorage.getItem(key),
    write: (key, value) => {
      try {
        window.localStorage.setItem(key, value);
      } catch (error) {
        // Quota or a revoked permission: keep running on what is in memory, and say so.
        console.warn(`Could not save "${key}" on this device.`, error);
      }
    },
    remove: (key) => {
      window.localStorage.removeItem(key);
    },
    clear: () => {
      window.localStorage.clear();
    },
  };
}

/**
 * Reads and validates a JSON value. A value that is not valid JSON or fails the schema is
 * moved aside under `<key>.invalid` with a warning rather than silently discarded, and the
 * caller gets `null`, as if nothing were stored.
 */
export function readJson<T>(store: KeyValueStore, key: string, schema: z.ZodType<T>): T | null {
  const raw = store.read(key);
  if (raw === null) {
    return null;
  }
  const parsed = schema.safeParse(parseJsonOrUndefined(raw));
  if (parsed.success) {
    return parsed.data;
  }
  console.warn(`Stored "${key}" is not valid; kept it under "${key}${INVALID_VALUE_SUFFIX}".`);
  store.write(`${key}${INVALID_VALUE_SUFFIX}`, raw);
  store.remove(key);
  return null;
}

export function writeJson(store: KeyValueStore, key: string, value: unknown): void {
  store.write(key, JSON.stringify(value));
}

function parseJsonOrUndefined(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    // Not JSON at all; the schema check that follows reports it as invalid.
    return undefined;
  }
}
