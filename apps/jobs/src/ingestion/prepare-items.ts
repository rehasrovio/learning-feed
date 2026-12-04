import { newId, type NewItemRow } from '@learning-feed/db';
import { ITEM_AUTHOR_MAX_CHARS, itemSchema } from '@learning-feed/shared';
import { canonicalUrl } from './canonical-url.js';
import { contentHash } from './content-hash.js';
import type { FeedEntry, SourceToFetch } from './fetchers/fetcher.js';

/** An entry that could not become an item, and why. Logged, never silently dropped. */
export interface RejectedEntry {
  readonly entryId: string | null;
  readonly reason: string;
}

export interface PreparedEntries {
  readonly items: NewItemRow[];
  readonly rejected: RejectedEntry[];
}

/** The parts of the shared Item contract (LF-10) an entry must satisfy to be stored. */
const storableEntrySchema = itemSchema.pick({
  dedupeKey: true,
  kind: true,
  url: true,
  title: true,
  publishedAt: true,
  durationSeconds: true,
  rawPayload: true,
});

/**
 * An author is optional: a blank or over-long one is dropped rather than costing the
 * whole entry. The raw payload still holds what the source sent.
 */
function usableAuthor(author: string | null): string | null {
  const trimmed = author?.trim() ?? '';
  return trimmed === '' || trimmed.length > ITEM_AUTHOR_MAX_CHARS ? null : trimmed;
}

function prepareOne(
  entry: FeedEntry,
  source: SourceToFetch,
  fetchedAt: Date,
  makeId: () => string,
): NewItemRow | RejectedEntry {
  const reject = (reason: string): RejectedEntry => ({ entryId: entry.entryId, reason });
  if (entry.url === null) return reject('url: missing');

  let canonical: string;
  try {
    canonical = canonicalUrl(entry.url);
  } catch {
    return reject('url: not an absolute URL');
  }

  const parsed = storableEntrySchema.safeParse({
    // The source's own id identifies an entry best; the canonical URL stands in without one.
    dedupeKey: `${source.type}:${entry.entryId ?? canonical}`,
    kind: entry.kind,
    url: entry.url,
    title: entry.title ?? '',
    publishedAt: entry.publishedAt,
    durationSeconds: entry.durationSeconds,
    rawPayload: entry.rawPayload,
  });
  if (!parsed.success) {
    return reject(
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    );
  }

  const valid = parsed.data;
  return {
    id: makeId(),
    user_id: source.userId,
    source_id: source.id,
    dedupe_key: valid.dedupeKey,
    canonical_url: canonical,
    content_hash: contentHash(valid.title, entry.text),
    kind: valid.kind,
    url: valid.url,
    title: valid.title,
    author: usableAuthor(entry.author),
    published_at: valid.publishedAt === null ? null : new Date(valid.publishedAt),
    fetched_at: fetchedAt,
    duration_seconds: valid.durationSeconds,
    raw_payload_format: valid.rawPayload.format,
    raw_payload_body: valid.rawPayload.body,
  };
}

/**
 * Validates fetched entries against the shared Item contract and turns the valid ones
 * into rows: canonical URL, content hash and dedupe key derived here, in one place.
 * Duplicates are not removed here; the database's unique constraints do that.
 */
export function prepareItems(
  entries: readonly FeedEntry[],
  source: SourceToFetch,
  fetchedAt: Date,
  makeId: () => string = () => newId(),
): PreparedEntries {
  const items: NewItemRow[] = [];
  const rejected: RejectedEntry[] = [];
  for (const entry of entries) {
    const result = prepareOne(entry, source, fetchedAt, makeId);
    if ('reason' in result) rejected.push(result);
    else items.push(result);
  }
  return { items, rejected };
}
