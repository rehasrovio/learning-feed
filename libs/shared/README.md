# @learning-feed/shared

The contracts every part of Learning Feed agrees on: zod schemas, the TypeScript types derived from them, and named example fixtures. Data is validated with these schemas wherever it enters the system, so the static types and the runtime checks cannot drift apart. No database code, no endpoints, no UI.

## Using it

```ts
import { todayResponseSchema, type TodayResponse } from '@learning-feed/shared';
import { todayResponseFixtures } from '@learning-feed/shared/fixtures';
```

Fixtures live behind their own entry point so they stay out of production bundles. Each one is fixed (ids, times) and is proved to parse by `src/fixtures/fixtures.test.ts`.

`@learning-feed/shared/network` is for the servers only (it uses `node:net`): the address policy that decides which hosts the API and the jobs may request (public addresses on ports 80 and 443) and `decodeText`, which decodes a fetched body in its declared encoding. It has its own entry point and its own `tsconfig.json` with Node types, so the rest of the library stays free of Node and safe for the web app.

## Layout (by feature)

| Path               | Contents                                                                                                                                                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/common`       | ids (UUID), UTC timestamps, local dates, http(s) URLs, the pagination convention, local time in a user's time zone (`local-time.ts`: `timeZoneSchema`, `localTimeAt`, `localDateAt`, `addDays`, `zonedTimeToUtc`, built on `Intl`) |
| `src/auth`         | `GET /me` body: the signed-in email                                                                                                                                                                                                |
| `src/api`          | the one error response shape (`type`, `message`, `requestId`, optional `fieldErrors`)                                                                                                                                              |
| `src/topics`       | `Topic`: the chip on source cards in batches built before LF-54 (the Topics API was removed)                                                                                                                                       |
| `src/sources`      | `Source` (`rss` / `youtube` / `hn`): the source of cards in batches built before LF-54 (the Sources API was removed)                                                                                                               |
| `src/items`        | `Item`, with its `dedupeKey` and the raw payload kept as received                                                                                                                                                                  |
| `src/enrichment`   | `Enrichment`: summary and tags on source cards from before LF-54                                                                                                                                                                   |
| `src/batches`      | `Batch`, `BatchCard` (position, kind, reason it is here) and the Today API bodies                                                                                                                                                  |
| `src/interactions` | `Interaction` (`save` / `skip` / `open` / `more_like_this` / `done` / `unsave` / `answer`) and the action-sync API bodies                                                                                                          |
| `src/library`      | `GET /v1/library` query and response (`LibraryItem`, `LibraryState`)                                                                                                                                                               |
| `src/network`      | servers only, `@learning-feed/shared/network`: the outbound address policy and charset-aware body decoding                                                                                                                         |
| `src/fixtures`     | named examples of all of the above                                                                                                                                                                                                 |

## Rules the schemas enforce

- **Units in names.** Values that carry a unit say so: `freshnessHalfLifeHours`, `durationSeconds`, `itemsLast30Days`, `RAW_PAYLOAD_MAX_CHARS`.
- **Times** are ISO 8601 in UTC with `Z`; a batch's day (`batchDate`) is a local `YYYY-MM-DD`.
- **Source weight** is a whole number from 1 to 5 (3 is neutral).
- **Source stats** count the last `SOURCE_STATS_WINDOW_DAYS` (30) days: items fetched, cards shown, items saved and items skipped. `savedLast30Days` still accepts `null` ("not tracked") for older clients; the API always sends a number.
- **Pace** (LF-59) is 5, 10 or 15 minutes a day, which is 3, 5 or 8 ideas (`IDEAS_PER_PACE`); `batchSizeForPace` and `paceForBatchSize` map it to and from the deprecated batch size.
- **Batch size** is 10, 20 or 30, now the bound the pace stands for. A batch holds at most its size in cards, numbered 1, 2, 3 … with no gaps, and each item at most once. It may hold fewer, or none.
- **Card kinds** are `article`, `video`, `paper`, `discussion`, `concept` and `resurfaced`; every card is backed by an item.
- **Request bodies are strict**: unknown fields are rejected, so typos fail loudly. The owner (`userId`) never travels in a request; it comes from the session.
- **Lists are paginated** with `{ cursor?, limit }` in and `{ items, nextCursor }` out, at most 100 per page.
- **Interactions carry a client-generated `id`** that doubles as the idempotency key, so a retried offline sync is answered `duplicate` instead of being recorded twice.

## Commands

From the repository root: `npx nx test @learning-feed/shared`, `npx nx lint @learning-feed/shared`, `npx nx typecheck @learning-feed/shared`.
