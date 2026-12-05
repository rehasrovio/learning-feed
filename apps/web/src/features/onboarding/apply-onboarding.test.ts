import { PAGE_LIMIT_MAX } from '@learning-feed/shared';
import { sourceFixtures, topicFixtures } from '@learning-feed/shared/fixtures';
import { describe, expect, it, vi } from 'vitest';
import type { FeedSource, StarterSource } from '../../data/feed-source.js';
import { createFixtureFeedSource } from '../../data/fixture-feed-source.js';
import { NetworkError, RejectedRequestError } from '../../data/request-errors.js';
import { applyOnboarding } from './apply-onboarding.js';

const signal = new AbortController().signal;
/** A settings change that keeps the defaults' batch size; these tests are about topics and sources. */
const NO_SETTINGS = { batchSize: 10 } as const;
const newStarter: StarterSource = {
  name: 'Julia Evans',
  url: 'https://jvns.ca/atom.xml',
  type: 'rss',
};
const followedStarter: StarterSource = {
  name: sourceFixtures.engineeringBlog.name,
  url: sourceFixtures.engineeringBlog.url,
  type: 'rss',
};

async function topicNames(feedSource: FeedSource): Promise<string[]> {
  const page = await feedSource.listTopics({ limit: PAGE_LIMIT_MAX }, signal);
  return page.items.map((topic) => topic.name);
}

describe('applying the onboarding picks', () => {
  it('creates picked suggestions, keeps existing topics, and returns every picked id', async () => {
    const feedSource = createFixtureFeedSource();
    const createTopic = vi.spyOn(feedSource, 'createTopic');

    const { topicIds } = await applyOnboarding(
      feedSource,
      {
        topics: [
          { id: topicFixtures.systemsDesign.id, name: topicFixtures.systemsDesign.name },
          { id: null, name: 'Databases' },
          { id: null, name: 'Security' },
        ],
        sources: [],
        settings: NO_SETTINGS,
      },
      signal,
    );

    expect(createTopic).toHaveBeenCalledTimes(2);
    expect(topicIds).toHaveLength(3);
    expect(topicIds[0]).toBe(topicFixtures.systemsDesign.id);
    expect(await topicNames(feedSource)).toEqual(expect.arrayContaining(['Databases', 'Security']));
  });

  it('looks up a topic created by an earlier, interrupted attempt instead of failing', async () => {
    const feedSource = createFixtureFeedSource();
    const earlier = await feedSource.createTopic({ name: 'Databases' });

    const { topicIds } = await applyOnboarding(
      feedSource,
      { topics: [{ id: null, name: 'databases' }], sources: [], settings: NO_SETTINGS },
      signal,
    );

    expect(topicIds).toEqual([earlier.id]);
  });

  it('adds approved starter sources and counts one already followed as added', async () => {
    const feedSource = createFixtureFeedSource();
    const addSource = vi.spyOn(feedSource, 'addSource');

    await applyOnboarding(
      feedSource,
      { topics: [], sources: [newStarter, followedStarter], settings: NO_SETTINGS },
      signal,
    );

    expect(addSource).toHaveBeenCalledWith({ url: newStarter.url, name: newStarter.name });
    const page = await feedSource.listSources({ limit: PAGE_LIMIT_MAX }, signal);
    expect(page.items.map((source) => source.url)).toContain(newStarter.url);
  });

  it('names the starter the server refused, so the user can untick it', async () => {
    const feedSource: FeedSource = {
      ...createFixtureFeedSource(),
      addSource: () =>
        Promise.reject(new RejectedRequestError('No feed was found at this address.')),
    };

    await expect(
      applyOnboarding(
        feedSource,
        { topics: [], sources: [newStarter], settings: NO_SETTINGS },
        signal,
      ),
    ).rejects.toThrow('Could not add Julia Evans: No feed was found at this address.');
  });

  it('passes a network failure on unchanged', async () => {
    const offline = new NetworkError('Could not reach the server.');
    const feedSource: FeedSource = {
      ...createFixtureFeedSource(),
      createTopic: () => Promise.reject(offline),
    };

    await expect(
      applyOnboarding(
        feedSource,
        { topics: [{ id: null, name: 'Rust' }], sources: [], settings: NO_SETTINGS },
        signal,
      ),
    ).rejects.toBe(offline);
  });

  it('saves the batch size and time zone on the server', async () => {
    const feedSource = createFixtureFeedSource();

    await applyOnboarding(
      feedSource,
      { topics: [], sources: [], settings: { batchSize: 20, timeZone: 'Asia/Kolkata' } },
      signal,
    );

    expect(await feedSource.getSettings(signal)).toEqual({
      batchSize: 20,
      refreshMinuteOfDay: 420,
      timeZone: 'Asia/Kolkata',
    });
  });
});
