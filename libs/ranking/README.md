# @learning-feed/ranking

Decides what goes into a day's batch. Pure functions over the `@learning-feed/shared` types: no database, no network, no clock (the build time is passed in as `now`). The daily build job (`build-batch` in [apps/jobs](../../apps/jobs/README.md#daily-batch)) loads the candidates, calls `selectBatch` and stores the result; the enrichment job uses `scoreCandidate` to pick which items to summarise.

## Using it

```ts
import { selectBatch } from '@learning-feed/ranking';

const cards = selectBatch({ candidates, topics, size: 10, now: new Date(buildTimeUtc) });
// cards: RankedCard[] = BatchCard (position, kind, itemId, reason) + topicId + score
```

A candidate is `{ item, source, tags }`: the item, the source it came from and its enrichment tags (empty before enrichment). Validate records with the shared schemas where they enter the system; `selectBatch` throws `RankingInputError` when the candidates contradict each other (same item twice, an item with the wrong source, or records of more than one user).

## Score

```
score = source weight × topic match × freshness
```

| Factor        | Values                                                                                                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source weight | The source's weight, 1 to 5 (3 is neutral).                                                                                                                                      |
| Topic match   | 1.5 when the item's own tags name one of the user's topics; 1 when only its source is filed under one; 0.5 otherwise (`TOPIC_MATCH_FACTORS`).                                    |
| Freshness     | `2 ^ (−ageHours / halfLifeHours)`, the half-life law: 1 when new, ½ at one half-life, ¼ at two. Age counts from `publishedAt`, or `fetchedAt` when there is none; never below 0. |

The half-life is the chip topic's `freshnessHalfLifeHours`, or 48 hours (`FRESHNESS_HALF_LIFE_HOURS_DEFAULT`) when no topic matches.

## Which topic shows on a card's chip

When an item matches several of the user's topics, the chip shows one, chosen by the first rule that separates them:

1. a topic named by the item's own tags beats one its source is only filed under;
2. then the topic the source lists first (the order the user filed it in);
3. then topic name, then topic id.

The same topic's half-life is used for freshness. `RankedCard.topicId` carries it, or `null` when no topic matches.

## Building the batch

1. Muted sources are dropped.
2. The rest are scored and sorted: higher score first, then newer first, then by item id, so the same input in any order gives the same batch.
3. Cards are taken best first, skipping a source once it has its fair share, until the batch reaches its size (10, 20 or 30) or the candidates run out. The batch may be shorter than its size, never longer.

**Fair share** (`fairShareCap`): an even split between the sources that have candidates today, rounded up, but never less than 30% of the batch. A lone source may fill the batch; with four or more sources none takes more than 3 cards of 10. `perSourceCap` overrides it.

## Why a card is here

Each card carries a reason (`code` and a footer line of at most 120 characters, long names cut with `…`). The first true statement wins:

| When                              | Code                 | Label                                     |
| --------------------------------- | -------------------- | ----------------------------------------- |
| Source weight 4 or 5              | `high_source_weight` | From {source}, a source you weighted high |
| The item's tags name a topic      | `topic_match`        | About {topic}, one of your topics         |
| Younger than its half-life        | `fresh_from_source`  | New from {source}                         |
| Its source is filed under a topic | `topic_match`        | Filed under {topic}                       |
| Otherwise                         | `fresh_from_source`  | From {source}, one of your sources        |

## Tests

Property-based tests (fast-check) prove that freshness halves at every half-life, that a higher weight or a newer item never scores lower, that no source exceeds its cap, that a batch never exceeds its size and fills as far as the cap allows, and that the same input in any order gives the same batch.

From the repository root: `npx nx test @learning-feed/ranking`, `npx nx lint @learning-feed/ranking`, `npx nx typecheck @learning-feed/ranking`.
