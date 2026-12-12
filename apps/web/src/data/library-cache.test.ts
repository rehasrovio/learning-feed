import { libraryResponseFixtures } from '@learning-feed/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { createMemoryStore } from '../platform/storage.js';
import type { FeedSource } from './feed-source.js';
import { createFixtureFeedSource } from './fixture-feed-source.js';
import { createLibraryCache, LIBRARY_CACHE_MAX_VIEWS, withLibraryCache } from './library-cache.js';
import { NetworkError, UnauthenticatedError } from './request-errors.js';

const signal = new AbortController().signal;

function failingWith(error: Error): FeedSource {
  return { ...createFixtureFeedSource(), getLibrary: () => Promise.reject(error) };
}

describe('the Library kept on the device', () => {
  it('answers a first page offline from the last copy of the same view', async () => {
    const cache = createLibraryCache(createMemoryStore());
    const online = await withLibraryCache(createFixtureFeedSource(), cache).getLibrary(
      { state: 'all' },
      signal,
    );
    const offline = withLibraryCache(failingWith(new NetworkError('offline')), cache);

    await expect(offline.getLibrary({ state: 'all' }, signal)).resolves.toEqual(online);
    await expect(offline.getLibrary({ state: 'done' }, signal)).rejects.toBeInstanceOf(
      NetworkError,
    );
  });

  it('never answers a later page or a lost session from the device', async () => {
    const cache = createLibraryCache(createMemoryStore());
    cache.write({ state: 'all' }, libraryResponseFixtures.all);

    await expect(
      withLibraryCache(failingWith(new NetworkError('offline')), cache).getLibrary(
        { state: 'all', cursor: 'next' },
        signal,
      ),
    ).rejects.toBeInstanceOf(NetworkError);
    await expect(
      withLibraryCache(failingWith(new UnauthenticatedError()), cache).getLibrary(
        { state: 'all' },
        signal,
      ),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it(`keeps at most ${String(LIBRARY_CACHE_MAX_VIEWS)} views, the most recent`, () => {
    const cache = createLibraryCache(createMemoryStore());
    for (let limit = 1; limit <= LIBRARY_CACHE_MAX_VIEWS + 1; limit += 1) {
      cache.write({ state: 'all', limit }, libraryResponseFixtures.empty);
    }

    expect(cache.read({ state: 'all', limit: 1 })).toBeNull();
    expect(cache.read({ state: 'all', limit: LIBRARY_CACHE_MAX_VIEWS + 1 })).not.toBeNull();
  });
});
