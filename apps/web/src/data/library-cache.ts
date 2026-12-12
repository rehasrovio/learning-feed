import { libraryResponseSchema, type LibraryResponse } from '@learning-feed/shared';
import { z } from 'zod';
import { readJson, writeJson, type KeyValueStore } from '../platform/storage.js';
import type { FeedSource, LibraryPageRequest } from './feed-source.js';
import { UnauthenticatedError } from './request-errors.js';

/**
 * The first page of each Library view the user loaded, kept on the device (LF-21), so the
 * Library and the Done screen's "worth revisiting" pick show offline. Only first pages
 * are kept (older pages need the server), at most `LIBRARY_CACHE_MAX_VIEWS` of them: the
 * four filters, and the Done screen's pick.
 */
export const LIBRARY_CACHE_KEY = 'lf.library-cache.v1';
export const LIBRARY_CACHE_MAX_VIEWS = 8;

const cachedViewsSchema = z.array(z.object({ view: z.string(), response: libraryResponseSchema }));

function viewOf({ state, order = 'newest', limit }: LibraryPageRequest): string {
  return `${state}/${order}/${String(limit ?? 'default')}`;
}

export interface LibraryCache {
  read(request: LibraryPageRequest): LibraryResponse | null;
  write(request: LibraryPageRequest, response: LibraryResponse): void;
}

export function createLibraryCache(store: KeyValueStore): LibraryCache {
  const views = () => readJson(store, LIBRARY_CACHE_KEY, cachedViewsSchema) ?? [];
  return {
    read: (request) => views().find((entry) => entry.view === viewOf(request))?.response ?? null,
    write: (request, response) => {
      const view = viewOf(request);
      const others = views().filter((entry) => entry.view !== view);
      writeJson(
        store,
        LIBRARY_CACHE_KEY,
        [{ view, response }, ...others].slice(0, LIBRARY_CACHE_MAX_VIEWS),
      );
    },
  };
}

/**
 * Wraps a source so each first page of the Library it answers is cached, and a failed
 * request for a first page falls back to the cached copy. A later page, a lost session or
 * nothing cached lets the error through, so the screen can show it.
 */
export function withLibraryCache(source: FeedSource, cache: LibraryCache): FeedSource {
  return {
    ...source,
    getLibrary: async (request, signal) => {
      const firstPage = request.cursor === undefined;
      try {
        const response = await source.getLibrary(request, signal);
        if (firstPage) cache.write(request, response);
        return response;
      } catch (error) {
        const cached = firstPage ? cache.read(request) : null;
        if (cached === null || error instanceof UnauthenticatedError) throw error;
        console.warn('Showing the Library from this device; the source did not answer.', error);
        return cached;
      }
    },
  };
}
