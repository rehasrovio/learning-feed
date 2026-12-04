import type { ItemKind, RawPayload, SourceType } from '@learning-feed/shared';

/** The parts of a source a fetcher needs. */
export interface SourceToFetch {
  readonly id: string;
  readonly userId: string;
  readonly type: SourceType;
  /** Feed URL for `rss` and `youtube`; ignored for `hn`, which reads the public API. */
  readonly url: string;
}

/**
 * One entry as a fetcher found it, before validation. Fields the source did not provide
 * are `null`; `prepareItems` decides whether the entry is usable.
 */
export interface FeedEntry {
  /** The source's own identifier for the entry: RSS `guid`, Atom `id`, Hacker News id. */
  readonly entryId: string | null;
  /** Absolute link to the thing itself, already resolved against the feed URL. */
  readonly url: string | null;
  readonly title: string | null;
  readonly author: string | null;
  /** ISO 8601 UTC, or `null` when the source gave no date or one that does not parse. */
  readonly publishedAt: string | null;
  /** Description or summary, used only for the content hash. */
  readonly text: string | null;
  readonly kind: ItemKind;
  readonly durationSeconds: number | null;
  /** The entry exactly as received. */
  readonly rawPayload: RawPayload;
}

/**
 * Fetches a source's current entries. Throws `SourceFetchError` when the source cannot be
 * read or is not the format expected.
 */
export type Fetcher = (source: SourceToFetch, signal: AbortSignal) => Promise<FeedEntry[]>;

/** One fetcher per source type; the `Record` makes adding a type without one a type error. */
export type Fetchers = Readonly<Record<SourceType, Fetcher>>;
