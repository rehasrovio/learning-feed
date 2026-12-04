import { describe, expect, it } from 'vitest';
import {
  URL_MAX_CHARS,
  hasNoDuplicates,
  httpUrlSchema,
  idSchema,
  localDateSchema,
  utcTimestampSchema,
} from './primitives.js';

describe('idSchema', () => {
  it('accepts a UUID', () => {
    expect(idSchema.safeParse('30000000-0000-4000-8000-000000000001').success).toBe(true);
  });

  it.each(['', '42', 'not-a-uuid', '30000000-0000-4000-8000-00000000000'])(
    'rejects %j, which is not a UUID',
    (value) => {
      expect(idSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe('utcTimestampSchema', () => {
  it.each(['2026-12-04T07:30:00Z', '2026-12-04T07:30:00.123Z'])('accepts UTC time %s', (value) => {
    expect(utcTimestampSchema.safeParse(value).success).toBe(true);
  });

  it.each(['2026-12-04T07:30:00+02:00', '2026-12-04T07:30:00', '2026-12-04', 'yesterday'])(
    'rejects %s, which is not an ISO time in UTC',
    (value) => {
      expect(utcTimestampSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe('localDateSchema', () => {
  it('accepts a calendar day', () => {
    expect(localDateSchema.safeParse('2026-12-04').success).toBe(true);
  });

  it.each(['2026-13-01', '2026-02-30', '04/12/2026', '2026-12-04T00:00:00Z'])(
    'rejects %s',
    (value) => {
      expect(localDateSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe('httpUrlSchema', () => {
  it.each(['https://example.com/feed.xml', 'http://example.com/'])('accepts %s', (value) => {
    expect(httpUrlSchema.safeParse(value).success).toBe(true);
  });

  it.each(['javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com/', 'example.com'])(
    'rejects %s, which is not an absolute http(s) URL',
    (value) => {
      expect(httpUrlSchema.safeParse(value).success).toBe(false);
    },
  );

  it('accepts a URL at the length limit and rejects one past it', () => {
    const prefix = 'https://example.com/';
    const atLimit = prefix + 'a'.repeat(URL_MAX_CHARS - prefix.length);
    expect(httpUrlSchema.safeParse(atLimit).success).toBe(true);
    expect(httpUrlSchema.safeParse(`${atLimit}a`).success).toBe(false);
  });
});

describe('hasNoDuplicates', () => {
  it('is true for an empty list and for distinct values', () => {
    expect(hasNoDuplicates([])).toBe(true);
    expect(hasNoDuplicates(['a', 'b'])).toBe(true);
  });

  it('is false when a value repeats', () => {
    expect(hasNoDuplicates(['a', 'b', 'a'])).toBe(false);
  });
});
