# @learning-feed/db

The database layer shared by the apps: Kysely table types, the migrations, the migrator, a connection to Postgres (Neon) and PGlite helpers for tests. No business logic.

## Using it

```ts
import {
  createPostgresDatabase,
  isUniqueViolation,
  migrateToLatest,
  newId,
  type Database,
} from '@learning-feed/db';
import { createTestDatabase, insertTestUser } from '@learning-feed/db/testing'; // tests only
```

`isUniqueViolation(error, '<constraint or index name>')` tells data access that Postgres refused a row for a named uniqueness rule, so a race becomes a domain error instead of a check-then-insert.

`createTestDatabase()` returns a fresh, migrated, in-memory Postgres (PGlite) for one test; call `destroy()` when done. There is no other local database (see [docs/decisions/0001-one-environment.md](../../docs/decisions/0001-one-environment.md)).

## Schema

| Table                   | What                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`                 | One row per person, `email` unique and lower-cased. The signed-in session's email resolves to it. Daily batch settings: `batch_size` (10, 20 or 30; default 10), `refresh_minute_of_day` (0–1439; default 420 = 07:00) and `time_zone` (IANA name; default `UTC`). `blocked_at`, when set, refuses the account (LF-61).                                                                                                                         |
| `topics`                | What a user wants to learn about; name unique per user, ignoring case; `freshness_half_life_hours`.                                                                                                                                                                                                                                                                                                                                             |
| `sources`               | Feeds a user chose: `type` (`rss`, `youtube`, `hn`), `url` (unique per user), `weight` 1–5, `muted`.                                                                                                                                                                                                                                                                                                                                            |
| `source_topics`         | Which topics a source is filed under.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `items`                 | Something in a user's world to read, in one of two shapes (`origin`, decision 0004). `source`: an ingested entry, with the raw payload kept as received, unique per user on `dedupe_key`, `canonical_url` and `content_hash` (SHA-256). `library` (LF-45): the user's copy of a published card or lesson, created when first served, with `content_item_id` and the version served and no source columns; unique per user on `content_item_id`. |
| `user_subjects`         | The subjects a user follows (LF-45); the daily batch draws library content from them. Goes with its user.                                                                                                                                                                                                                                                                                                                                       |
| `request_counts`        | Requests per user per UTC minute (`window_start`), for the API's rate limit (LF-61). Deleted after a day by `build-batch`; goes with its user.                                                                                                                                                                                                                                                                                                  |
| `item_topics`           | Which topics an item is filed under (filled by later tickets).                                                                                                                                                                                                                                                                                                                                                                                  |
| `source_fetches`        | One row per fetch of a source: when, `succeeded` or `failed`, counts seen / stored / rejected, and for failures a `failure_reason`.                                                                                                                                                                                                                                                                                                             |
| `item_enrichments`      | An item's summary and tags (LF-4), at most one row per item: `method` `ai` (with `model`) or `extractive`. Written only by the jobs.                                                                                                                                                                                                                                                                                                            |
| `enrichment_quarantine` | Model answers that failed validation: `reason` (`empty_answer`, `not_json`, `schema_mismatch`), `detail` and the answer as received.                                                                                                                                                                                                                                                                                                            |
| `daily_batches`         | One user's batch for one local day (`batch_date`, a `date`): `size` and `generated_at`. At most one per user per day (`daily_batches_user_date_unique`).                                                                                                                                                                                                                                                                                        |
| `batch_items`           | The cards of a batch: `position` 1–30, the item (once per batch), `kind`, the reason (`reason_code`, `reason_label`), the chip `topic_id` and the ranking `score`.                                                                                                                                                                                                                                                                              |
| `interactions`          | Save, skip, open and more-like-this actions. Key `(user_id, id)`, `id` from the client (the idempotency key). An action on a card references that card; `occurred_at <= received_at`.                                                                                                                                                                                                                                                           |

Rules: every table carries `user_id`, and child rows reference their parent by `(id, user_id)`, so nothing can point at another user's rows. Ids are UUIDv7, generated by `newId()`. Timestamps are `timestamptz`. Limits mirror `libs/shared` as literals in the migration.

Since LF-54 ([decision 0006](../../docs/decisions/0006-library-only.md)) nothing writes `topics`, `sources`, `source_topics`, `source_fetches`, `item_topics`, `item_enrichments` or `enrichment_quarantine`, and no new `items` row has `origin = 'source'`. The tables and their rows are kept: batches built before then still show their source cards, and dropping them is a separate, approved change.

Deletion: deleting a user deletes everything they own; a source with items cannot be deleted (no API deletes sources yet); topic links, fetch records, enrichments and quarantined answers go with their parent. Batches, cards and actions are kept (at most 30 cards a day); cards and actions go with their item, and a deleted topic leaves its cards without a chip.

Dates: a `date` column (`batch_date`) is read back as its `YYYY-MM-DD` text, on Neon and on PGlite alike (`date-type.ts`), because the drivers would otherwise turn it into a `Date` at local midnight and shift the day on a machine not in UTC.

## Migrations

Files in `src/migrations`, named `<UTC timestamp>_<what>.ts`, each with `up` and `down`, listed in `src/migrations/index.ts`. Never edit one that has run against Neon; add a new one. Every test run applies them to PGlite and `src/migrator.test.ts` runs them down and up again.

From the repository root: `npm run db:migrate` (up to latest) and `npm run db:migrate:down` (one step back), against `DATABASE_URL`.

## Commands

`npx nx test @learning-feed/db`, `npx nx lint @learning-feed/db`, `npx nx typecheck @learning-feed/db`.
