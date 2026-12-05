import type { Item, Source, Tag } from '@learning-feed/shared';

/** What ranking needs of an item: everything but the raw payload the source sent. */
export type RankedItem = Omit<Item, 'rawPayload'>;

/**
 * One item that could go into a batch, with the source it came from and the topic tags
 * its enrichment gave it (LF-4). `tags` is empty when the item has not been enriched yet;
 * it can still be ranked on its source's topics.
 *
 * Callers validate these records with the `@learning-feed/shared` schemas where they
 * enter the system (database rows, API bodies); ranking trusts their shape but checks
 * that they belong together (see `selectBatch`).
 */
export interface RankingCandidate {
  /** The item without its raw payload: ranking never reads it, so callers need not load it. */
  readonly item: RankedItem;
  readonly source: Source;
  readonly tags: readonly Tag[];
}
