import { describe, expect, it } from 'vitest';
import type { FeedSource } from '../../data/feed-source.js';
import { createFixtureFeedSource } from '../../data/fixture-feed-source.js';
import { NetworkError } from '../../data/request-errors.js';
import { applyOnboarding } from './apply-onboarding.js';

const signal = new AbortController().signal;

describe('applying the onboarding picks', () => {
  it('follows the picked subjects and saves the pace and time zone', async () => {
    const feedSource = createFixtureFeedSource();

    await applyOnboarding(feedSource, {
      subjects: ['science', 'psychology'],
      settings: { paceMinutes: 15, timeZone: 'Asia/Kolkata' },
    });

    expect((await feedSource.getSubjects(signal)).followed.toSorted()).toEqual([
      'psychology',
      'science',
    ]);
    expect(await feedSource.getSettings(signal)).toEqual({
      paceMinutes: 15,
      batchSize: 30,
      refreshMinuteOfDay: 420,
      timeZone: 'Asia/Kolkata',
    });
  });

  it('gives the same result when run again after an interrupted attempt', async () => {
    const feedSource = createFixtureFeedSource();
    const picked = { subjects: ['technology'], settings: { paceMinutes: 5 } } as const;

    await applyOnboarding(feedSource, picked);
    await applyOnboarding(feedSource, picked);

    expect((await feedSource.getSubjects(signal)).followed).toEqual(['technology']);
  });

  it('passes a network failure on unchanged', async () => {
    const offline = new NetworkError('Could not reach the server.');
    const feedSource: FeedSource = {
      ...createFixtureFeedSource(),
      updateSubjects: () => Promise.reject(offline),
    };

    await expect(
      applyOnboarding(feedSource, { subjects: ['science'], settings: { paceMinutes: 5 } }),
    ).rejects.toBe(offline);
  });
});
