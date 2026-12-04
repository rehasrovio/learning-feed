import type { TodayResponse } from '@learning-feed/shared';
import { todayResponseFixtures } from '@learning-feed/shared/fixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '../platform/storage.js';
import type { FeedSource } from './feed-source.js';
import { createFixtureFeedSource } from './fixture-feed-source.js';
import { UnauthenticatedError } from './request-errors.js';
import { createTodayCache, withTodayCache } from './today-cache.js';

const today = '2026-12-04';
const yesterday = '2026-12-03';
const signal = new AbortController().signal;

function sourceAnswering(answer: () => Promise<TodayResponse>): FeedSource {
  return { ...createFixtureFeedSource(), getToday: answer };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('today cache', () => {
  it('returns the cached batch only for the day it was cached for', () => {
    const cache = createTodayCache(createMemoryStore());
    cache.write(today, todayResponseFixtures.ready);

    expect(cache.read(today)).toEqual(todayResponseFixtures.ready);
    expect(cache.read(yesterday)).toBeNull();
  });

  it('caches every successful answer', async () => {
    const cache = createTodayCache(createMemoryStore());
    const source = withTodayCache(
      sourceAnswering(() => Promise.resolve(todayResponseFixtures.ready)),
      cache,
    );

    await source.getToday(today, signal);

    expect(cache.read(today)).toEqual(todayResponseFixtures.ready);
  });

  it('answers from the cache when the source fails, so the batch reads offline', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cache = createTodayCache(createMemoryStore());
    cache.write(today, todayResponseFixtures.ready);
    const source = withTodayCache(
      sourceAnswering(() => Promise.reject(new TypeError('Failed to fetch'))),
      cache,
    );

    await expect(source.getToday(today, signal)).resolves.toEqual(todayResponseFixtures.ready);
  });

  it('passes the failure on when nothing is cached for the day', async () => {
    const cache = createTodayCache(createMemoryStore());
    cache.write(yesterday, todayResponseFixtures.ready);
    const source = withTodayCache(
      sourceAnswering(() => Promise.reject(new TypeError('Failed to fetch'))),
      cache,
    );

    await expect(source.getToday(today, signal)).rejects.toThrow('Failed to fetch');
  });

  it('passes a lost session on even when the day is cached, so the app asks to sign in', async () => {
    const cache = createTodayCache(createMemoryStore());
    cache.write(today, todayResponseFixtures.ready);
    const source = withTodayCache(
      sourceAnswering(() => Promise.reject(new UnauthenticatedError())),
      cache,
    );

    await expect(source.getToday(today, signal)).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it('passes the topic calls through unchanged', async () => {
    const cache = createTodayCache(createMemoryStore());
    const source = withTodayCache(createFixtureFeedSource(), cache);

    const created = await source.createTopic({ name: 'Rust' });
    const listed = await source.listTopics({ limit: 100 }, signal);

    expect(listed.items.map((topic) => topic.id)).toContain(created.id);
  });
});
