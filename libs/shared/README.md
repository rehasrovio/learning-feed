# @learning-feed/shared

The contracts every part of Learning Feed agrees on: zod schemas, the TypeScript types derived from them, and named example fixtures. Data is validated with these schemas wherever it enters the system, so the static types and the runtime checks cannot drift apart. No database code, no endpoints, no UI.

## Using it

```ts
import { todayResponseSchema, type TodayResponse } from '@learning-feed/shared';
import { todayResponseFixtures } from '@learning-feed/shared/fixtures';
```

Fixtures live behind their own entry point so they stay out of production bundles. Each one is fixed (ids, times) and is proved to parse by `src/fixtures/fixtures.test.ts`.

## Layout (by feature)

| Path               | Contents                                                                                                                                                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/common`       | ids (UUID), UTC timestamps, local dates, http(s) URLs, the pagination convention, local time in a user's time zone (`local-time.ts`: `timeZoneSchema`, `localTimeAt`, `localDateAt`, `addDays`, `zonedTimeToUtc`, built on `Intl`) |
| `src/auth`         | `GET /me` body: the signed-in email                                                                                                                                                                                                |
| `src/api`          | the one error response shape (`type`, `message`, `requestId`, optional `fieldErrors`)                                                                                                                                              |
| `src/topics`       | `Topic`, with `freshnessHalfLifeHours` for ranking, and the Topics API bodies                                                                                                                                                      |
| `src/sources`      | `Source` (`rss` / `youtube` / `hn`, weight, muted) and the Sources API bodies                                                                                                                                                      |
| `src/items`        | `Item`, with its `dedupeKey` and the raw payload kept as received                                                                                                                                                                  |
| `src/enrichment`   | `Enrichment`: summary, tags, and whether the AI or the extractive fallback wrote it                                                                                                                                                |
| `src/batches`      | `Batch`, `BatchCard` (position, kind, reason it is here) and the Today API bodies                                                                                                                                                  |
| `src/interactions` | `Interaction` (`save` / `skip` / `open` / `more_like_this`) and the action-sync API bodies                                                                                                                                         |
| `src/fixtures`     | named examples of all of the above                                                                                                                                                                                                 |

## Rules the schemas enforce

- **Units in names.** Values that carry a unit say so: `freshnessHalfLifeHours`, `durationSeconds`, `itemsLast30Days`, `RAW_PAYLOAD_MAX_CHARS`.
- **Times** are ISO 8601 in UTC with `Z`; a batch's day (`batchDate`) is a local `YYYY-MM-DD`.
- **Source weight** is a whole number from 1 to 5 (3 is neutral).
- **Source stats** say `null` for what the server does not count yet (`savedLast30Days` until interactions are stored), never a made-up zero.
- **Batch size** is 10, 20 or 30. A batch holds at most its size in cards, numbered 1, 2, 3 … with no gaps, and each item at most once. It may hold fewer, or none.
- **Card kinds** are `article`, `video`, `paper`, `discussion`, `concept` and `resurfaced`; every card is backed by an item.
- **Request bodies are strict**: unknown fields are rejected, so typos fail loudly. The owner (`userId`) never travels in a request; it comes from the session.
- **Lists are paginated** with `{ cursor?, limit }` in and `{ items, nextCursor }` out, at most 100 per page.
- **Interactions carry a client-generated `id`** that doubles as the idempotency key, so a retried offline sync is answered `duplicate` instead of being recorded twice.

## Commands

From the repository root: `npx nx test @learning-feed/shared`, `npx nx lint @learning-feed/shared`, `npx nx typecheck @learning-feed/shared`.
