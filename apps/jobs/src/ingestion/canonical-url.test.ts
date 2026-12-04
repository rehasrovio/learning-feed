import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalUrl } from './canonical-url.js';

describe('canonicalUrl', () => {
  it.each([
    [
      'drops campaign tags and the fragment',
      'https://blog.example.com/post?utm_source=rss&utm_medium=feed#comments',
      'https://blog.example.com/post',
    ],
    [
      'lower-cases the scheme and host but not the path',
      'HTTPS://Blog.Example.COM/Posts/Queues',
      'https://blog.example.com/Posts/Queues',
    ],
    [
      'drops the default port',
      'https://blog.example.com:443/post',
      'https://blog.example.com/post',
    ],
    [
      'sorts the parameters that matter',
      'https://www.youtube.com/watch?v=abc&list=xyz&fbclid=123',
      'https://www.youtube.com/watch?list=xyz&v=abc',
    ],
    ['keeps http and https apart', 'http://blog.example.com/post', 'http://blog.example.com/post'],
    ['keeps a trailing slash', 'https://blog.example.com/post/', 'https://blog.example.com/post/'],
  ])('%s', (_scenario, input, expected) => {
    expect(canonicalUrl(input)).toBe(expected);
  });

  it('gives the same answer for links that differ only in tracking and fragment', () => {
    expect(canonicalUrl('https://a.example/p?id=7&utm_campaign=x#top')).toBe(
      canonicalUrl('https://a.example/p?gclid=1&id=7'),
    );
  });

  it('throws for something that is not an absolute URL', () => {
    expect(() => canonicalUrl('/relative/path')).toThrow(TypeError);
  });

  it('is idempotent and never keeps a fragment or a campaign tag', () => {
    fc.assert(
      fc.property(fc.webUrl({ withQueryParameters: true, withFragments: true }), (url) => {
        const once = canonicalUrl(url);
        expect(canonicalUrl(once)).toBe(once);
        expect(once).not.toContain('#');
        expect([...new URL(once).searchParams.keys()].some((name) => name.startsWith('utm_'))).toBe(
          false,
        );
      }),
    );
  });
});
