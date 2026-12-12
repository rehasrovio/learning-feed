import { contentDetailFixtures } from '@learning-feed/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { createMemoryStore } from '../platform/storage.js';
import { CONTENT_CACHE_MAX_ITEMS, createContentCache, withContentCache } from './content-cache.js';
import { createFixtureFeedSource } from './fixture-feed-source.js';
import { NetworkError, UnauthenticatedError } from './request-errors.js';

const signal = new AbortController().signal;
const card = contentDetailFixtures.science.card;

function failingWith(error: Error) {
  return { ...createFixtureFeedSource(), getContent: () => Promise.reject(error) };
}

describe('content kept on the device', () => {
  it('keeps what was opened and reads it offline afterwards', async () => {
    const cache = createContentCache(createMemoryStore());
    await withContentCache(createFixtureFeedSource(), cache).getContent(card.id, signal);

    const offline = withContentCache(failingWith(new NetworkError('offline')), cache);

    await expect(offline.getContent(card.id, signal)).resolves.toEqual(card);
  });

  it('passes the error on when nothing is cached, or when the session is gone', async () => {
    const cache = createContentCache(createMemoryStore());
    cache.write(card);

    await expect(
      withContentCache(failingWith(new NetworkError('offline')), cache).getContent(
        contentDetailFixtures.science.lesson.id,
        signal,
      ),
    ).rejects.toBeInstanceOf(NetworkError);
    await expect(
      withContentCache(failingWith(new UnauthenticatedError()), cache).getContent(card.id, signal),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it(`keeps the ${String(CONTENT_CACHE_MAX_ITEMS)} most recently opened`, () => {
    const cache = createContentCache(createMemoryStore());
    for (let n = 0; n <= CONTENT_CACHE_MAX_ITEMS; n += 1) {
      cache.write({ ...card, id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}` });
    }

    expect(cache.read('00000000-0000-4000-8000-000000000000')).toBeNull();
    expect(
      cache.read(`00000000-0000-4000-8000-${String(CONTENT_CACHE_MAX_ITEMS).padStart(12, '0')}`),
    ).not.toBeNull();
  });
});
