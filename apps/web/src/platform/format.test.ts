import { describe, expect, it } from 'vitest';
import {
  formatAge,
  formatBatchDate,
  formatCardKind,
  formatDuration,
  formatDurationInWords,
  formatCount,
  formatLastFetched,
  formatProgress,
  formatSourceType,
} from './format.js';

const now = new Date('2026-12-04T12:00:00Z');

describe('formatBatchDate', () => {
  it('names the weekday, day and month of the batch', () => {
    expect(formatBatchDate('2026-12-04')).toBe('Friday 4 December');
  });
});

describe('formatAge', () => {
  it.each([
    ['2026-12-04T11:59:30Z', 'just now'],
    ['2026-12-04T11:15:00Z', '45 minutes ago'],
    ['2026-12-04T07:00:00Z', '5 hours ago'],
    ['2026-12-02T12:00:00Z', '2 days ago'],
    ['2026-11-13T12:00:00Z', '3 weeks ago'],
  ])('reads %s as "%s"', (publishedAt, expected) => {
    expect(formatAge(publishedAt, now)).toBe(expected);
  });

  it('reads a time in the future as just now', () => {
    expect(formatAge('2026-12-04T13:00:00Z', now)).toBe('just now');
  });

  it('returns null when the source gave no date', () => {
    expect(formatAge(null, now)).toBeNull();
  });
});

describe('formatDuration', () => {
  it.each([
    [59, '0:59'],
    [1260, '21:00'],
    [3723, '1:02:03'],
  ])('formats %i seconds as %s', (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected);
  });

  it('says the length in whole minutes for screen readers', () => {
    expect(formatDurationInWords(1260)).toBe('21 minutes');
    expect(formatDurationInWords(20)).toBe('1 minute');
  });
});

describe('formatCardKind', () => {
  it('gives every card kind a reader-facing label', () => {
    expect(formatCardKind('concept')).toBe('Key idea');
    expect(formatCardKind('resurfaced')).toBe('From your library');
  });
});

describe('formatProgress', () => {
  it('says where the reader is in the batch', () => {
    expect(formatProgress(7, 20)).toBe('7 of 20');
  });
});

describe('source formatting', () => {
  it('names each source type', () => {
    expect([formatSourceType('rss'), formatSourceType('youtube'), formatSourceType('hn')]).toEqual([
      'Feed',
      'YouTube',
      'Hacker News',
    ]);
  });

  it('says when a source was last fetched, or that it has not been', () => {
    expect(formatLastFetched('2026-12-04T09:00:00Z', now)).toBe('Fetched 3 hours ago');
    expect(formatLastFetched(null, now)).toBe('Not fetched yet');
  });

  it('pairs a count with the right noun and groups thousands', () => {
    expect(formatCount(1, 'item', 'items')).toBe('1 item');
    expect(formatCount(0, 'item', 'items')).toBe('0 items');
    expect(formatCount(1204, 'item', 'items')).toBe('1,204 items');
  });
});
