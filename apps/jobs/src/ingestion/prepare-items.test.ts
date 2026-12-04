import { describe, expect, it } from 'vitest';
import type { FeedEntry, SourceToFetch } from './fetchers/fetcher.js';
import { prepareItems } from './prepare-items.js';

const source: SourceToFetch = {
  id: '20000000-0000-4000-8000-000000000001',
  userId: 'a0000000-0000-4000-8000-000000000001',
  type: 'rss',
  url: 'https://engineering.example.com/feed.xml',
};
const fetchedAt = new Date('2026-12-04T06:00:00Z');
const fixedId = () => '30000000-0000-4000-8000-000000000001';

function entry(overrides: Partial<FeedEntry> = {}): FeedEntry {
  return {
    entryId: 'post-1',
    url: 'https://engineering.example.com/posts/1?utm_source=rss',
    title: '  Queues at scale ',
    author: 'Sam Example',
    publishedAt: '2026-12-03T15:00:00.000Z',
    text: 'Backpressure beat bigger queues.',
    kind: 'article',
    durationSeconds: null,
    rawPayload: { format: 'xml', body: '<item><title>Queues at scale</title></item>' },
    ...overrides,
  };
}

describe('prepareItems', () => {
  it('turns a valid entry into a row owned by the source and its user', () => {
    const { items, rejected } = prepareItems([entry()], source, fetchedAt, fixedId);

    expect(rejected).toEqual([]);
    expect(items).toEqual([
      {
        id: fixedId(),
        user_id: source.userId,
        source_id: source.id,
        dedupe_key: 'rss:post-1',
        canonical_url: 'https://engineering.example.com/posts/1',
        content_hash: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
        kind: 'article',
        url: 'https://engineering.example.com/posts/1?utm_source=rss',
        title: 'Queues at scale',
        author: 'Sam Example',
        published_at: new Date('2026-12-03T15:00:00Z'),
        fetched_at: fetchedAt,
        duration_seconds: null,
        raw_payload_format: 'xml',
        raw_payload_body: '<item><title>Queues at scale</title></item>',
      },
    ]);
  });

  it('falls back to the canonical URL for the dedupe key when the entry has no id', () => {
    const { items } = prepareItems([entry({ entryId: null })], source, fetchedAt, fixedId);

    expect(items[0]?.dedupe_key).toBe('rss:https://engineering.example.com/posts/1');
  });

  it.each([
    ['no link', { url: null }, 'url: missing'],
    ['a link that is not a URL', { url: 'not a url' }, 'url: not an absolute URL'],
    ['a javascript: link', { url: 'javascript:alert(1)' }, 'url:'],
    ['no title', { title: null }, 'title:'],
    ['a title over 500 characters', { title: 'x'.repeat(501) }, 'title:'],
    [
      'an empty raw payload',
      { rawPayload: { format: 'xml' as const, body: '' } },
      'rawPayload.body:',
    ],
  ])('rejects an entry with %s and says why', (_scenario, overrides, reason) => {
    const { items, rejected } = prepareItems([entry(overrides)], source, fetchedAt, fixedId);

    expect(items).toEqual([]);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.entryId).toBe('post-1');
    expect(rejected[0]?.reason).toContain(reason);
  });

  it('keeps an entry whose author is unusable, without the author', () => {
    const { items } = prepareItems(
      [entry({ author: '   ' }), entry({ entryId: 'post-2', author: 'a'.repeat(201) })],
      source,
      fetchedAt,
      fixedId,
    );

    expect(items.map((item) => item.author)).toEqual([null, null]);
  });

  it('keeps valid entries when others in the same feed are rejected', () => {
    const { items, rejected } = prepareItems(
      [entry({ title: null }), entry({ entryId: 'post-2' })],
      source,
      fetchedAt,
      fixedId,
    );

    expect(items.map((item) => item.dedupe_key)).toEqual(['rss:post-2']);
    expect(rejected).toHaveLength(1);
  });
});
