import { contentDetailSchema, idSchema, type ContentDetail } from '@learning-feed/shared';
import { z } from 'zod';
import { readJson, writeJson, type KeyValueStore } from '../platform/storage.js';
import type { FeedSource } from './feed-source.js';
import { UnauthenticatedError } from './request-errors.js';

/**
 * Library content the user opened, kept on the device so it reads offline afterwards
 * (LF-46). The most recently opened `CONTENT_CACHE_MAX_ITEMS` are kept: a lesson is a few
 * kilobytes, so this stays far inside the browser's storage.
 */
export const CONTENT_CACHE_KEY = 'lf.content-cache.v1';
export const CONTENT_CACHE_MAX_ITEMS = 30;

const cachedContentSchema = z.array(z.object({ id: idSchema, detail: contentDetailSchema }));

export interface ContentCache {
  read(id: string): ContentDetail | null;
  write(detail: ContentDetail): void;
}

export function createContentCache(store: KeyValueStore): ContentCache {
  const entries = () => readJson(store, CONTENT_CACHE_KEY, cachedContentSchema) ?? [];
  return {
    read: (id) => entries().find((entry) => entry.id === id)?.detail ?? null,
    write: (detail) => {
      const others = entries().filter((entry) => entry.id !== detail.id);
      writeJson(
        store,
        CONTENT_CACHE_KEY,
        [{ id: detail.id, detail }, ...others].slice(0, CONTENT_CACHE_MAX_ITEMS),
      );
    },
  };
}

/**
 * Wraps a source so each piece of content it answers is cached, and a failed request
 * falls back to the cached copy. With nothing cached, or a lost session, the error
 * propagates so the screen can show it.
 */
export function withContentCache(source: FeedSource, cache: ContentCache): FeedSource {
  return {
    ...source,
    getContent: async (id, signal) => {
      try {
        const detail = await source.getContent(id, signal);
        cache.write(detail);
        return detail;
      } catch (error) {
        const cached = cache.read(id);
        if (cached === null || error instanceof UnauthenticatedError) throw error;
        console.warn('Showing this content from the device; the source did not answer.', error);
        return cached;
      }
    },
  };
}
