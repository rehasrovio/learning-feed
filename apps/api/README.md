# API

HTTP API for Learning Feed, built with [Hono](https://hono.dev). Deployed as one Vercel Function under `/api`, on the web app's own origin ([deploy runbook](../../docs/runbooks/deploy.md)).

## Run and test

```sh
npx nx test @learning-feed/api
npx nx build @learning-feed/api
npx nx run @learning-feed/api:build:vercel   # the Vercel Function: dist/vercel/index.cjs
```

`createAppFromEnvironment()` builds the app from environment variables (`AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `DATABASE_URL`, optional `ALLOWED_EMAIL`) and throws `ConfigError` when any is missing or invalid, so the API refuses to start half-configured. Variables are listed, with placeholders, in the repository's `.env.example`.

`createApp({ basePath })` mounts every route below a path. On Vercel it is `/api` (`VERCEL_BASE_PATH`): `src/vercel/main.ts` builds the app from the environment with that base path and exports it as a Node `(req, res)` handler through `@hono/node-server`. Vercel hands the function a plain HTTP connection, so the handler restores the public `https://` address before the app sees the request (`withHttpsScheme`); Auth.js builds Google's redirect URI from it. `vite build --mode vercel` bundles the handler and every dependency into one CommonJS file, which `tools/vercel-output` puts in the deployment. Paths below are written without the `/api` prefix.

Tests never connect to Neon: `createApp` takes the database as a dependency, and the tests pass a fresh, migrated PGlite (`@learning-feed/db/testing`).

## Routes

| Route         | Access | What                                                                                                                                                                                                                                                                                      |
| ------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health` | public | Liveness check; never touches the database. `200 { status: 'ok' }`, `Cache-Control: no-store`.                                                                                                                                                                                            |
| `GET /ready`  | signed | Readiness: `select 1` within 3 s. `200 { status: 'ready', checks: { database: 'ok' } }`, or `503` with `not_ready` and `failed` / `timed_out`; the reason is only logged (`readiness.not_ready`). Wakes Neon, so it is signed: a public one would let anyone keep the free compute awake. |
| `/auth/*`     | public | Auth.js: `/auth/signin/google`, `/auth/callback/google`, `/auth/session`, `/auth/signout`, `/auth/csrf`.                                                                                                                                                                                  |
| `GET /me`     | signed | The email of the current session.                                                                                                                                                                                                                                                         |
| `/v1/*`       | signed | Versioned data routes, below. Each acts only on the signed-in user's own rows.                                                                                                                                                                                                            |
| anything else | signed | 404 for a signed-in user; 401 otherwise, so paths are not revealed.                                                                                                                                                                                                                       |

### Data routes (`/v1`)

Request and response bodies are the schemas in `libs/shared` (`src/batches/today-api.ts`, `src/interactions/interactions-api.ts`), validated on the way in.

| Route                                    | Body / query                                                                                                                | Answers                                                                                                                                                                                                                                    |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /v1/today`                          | `?date=YYYY-MM-DD` (the device's day; optional)                                                                             | `200 { status: 'ready', batch, cards }` or `200 { status: 'not_ready', batchDate, reason: 'no_sources' \| 'not_built_yet' }`. See Today below.                                                                                             |
| `POST /v1/interactions`                  | `{ interactions: [{ id, itemId, batchId, type, occurredAt }] }`, 1 to 100                                                   | `200 { results: [{ id, status: 'recorded' \| 'duplicate' }] }`, in the order sent. See Interactions below.                                                                                                                                 |
| `GET /v1/settings`                       | —                                                                                                                           | `200 { batchSize, refreshMinuteOfDay, timeZone }`: the caller's batch settings (defaults 10, 420 = 07:00, `UTC`).                                                                                                                          |
| `PATCH /v1/settings`                     | any of `{ batchSize: 10 \| 20 \| 30, refreshMinuteOfDay: 0–1439, timeZone: IANA name }`, at least one                       | `200` with the settings after the change. An unknown time zone is refused on `fieldErrors.timeZone`, so the hourly batch build never meets one it cannot read.                                                                             |
| `GET /v1/subjects`                       | —                                                                                                                           | `200 { followed: SubjectSlug[] }`: the subjects the caller follows, in catalogue order (LF-45). The daily batch draws library content from them.                                                                                           |
| `PUT /v1/subjects`                       | `{ followed: SubjectSlug[] }` (each once; `[]` unfollows all)                                                               | `200` with the followed subjects after the change. Replaces the whole list, so a retry is harmless. An unknown or repeated subject is `400 validation_failed`.                                                                             |
| `GET /v1/library`                        | `?state=unread\|read\|saved\|done\|all` (default `unread`), `?order=newest\|oldest` (default `newest`), `?limit`, `?cursor` | `200 { items: LibraryItem[], nextCursor }`: the caller's library cards and lessons under one filter, the filter's newest first, or oldest first with `order=oldest` (LF-19, LF-21, LF-58). See Library below.                              |
| `GET /v1/me`                             | —                                                                                                                           | `200 { email, role }`, role `reader` or `editor` (LF-37).                                                                                                                                                                                  |
| `DELETE /v1/me`                          | —                                                                                                                           | `204`: deletes the caller's account and every row with its `user_id`, records `account.deleted` in the audit trail (no email), and expires the session cookie (LF-61).                                                                     |
| `GET /v1/content`                        | `?limit`, `?cursor`, `?subject=technology\|psychology\|science\|business-economics`, `?type=card\|lesson`                   | `200 { items: ContentSummary[], nextCursor }`: published library content, newest first. Shared by every user; drafts and archived items never appear (decision 0004).                                                                      |
| `GET /v1/content/:id`                    | —                                                                                                                           | `200 ContentDetail` (current published version, document, sources, related items, prerequisites) with `ETag` and `Cache-Control: private, no-cache`; `304` when `If-None-Match` matches. `404` for drafts, archived and unknown ids alike. |
| `/v1/studio/*`                           | —                                                                                                                           | Editors only (Content Studio, decision 0004): `403 forbidden` for readers, checked before any route is matched.                                                                                                                            |
| `POST /v1/studio/backlog`                | `{ subject, subtopic?, concept, type: card \| lesson, difficulty, referenceUrls: 1–5 http(s) URLs }`                        | `201 BacklogItem`, every reference `pending`. The concept is reused when the subject has one of that name (ignoring case); a second card (or lesson) for it is `409 conflict`. Audited `content.created`.                                  |
| `GET /v1/studio/queue`                   | `?queue=awaiting_review\|rejected\|regeneration_requested\|backlog\|published\|archived&subject=&cursor=&limit=`            | Paginated, oldest first. Each item has its title, check outcome and `needsAttention` (a warning or flag).                                                                                                                                  |
| `GET /v1/studio/content/:id`             | —                                                                                                                           | The item, its draft (document, claims, sources, check report, `etag`, also sent as `ETag`), the collected sources with their text, references, published versions, reviews and the latest generation run. `Cache-Control: no-store`.       |
| `PATCH /v1/studio/content/:id/draft`     | `If-Match: <etag>`; `{ document, claims, sourceIds }`                                                                       | Replaces the draft and re-runs the automated checks. A stale `If-Match` is `409 conflict` (no lost edits); a missing one is `400`. Audited `content.edited`.                                                                               |
| `POST /v1/studio/content/:id/approve`    | optional `If-Match`                                                                                                         | Publishes the draft as the next immutable version. `409` while a blocking check fails or unless the draft awaits review. Audited `content.approved` and `content.published`.                                                               |
| `POST /v1/studio/content/:id/reject`     | `{ reason }`                                                                                                                | The draft leaves the review queue with the reason recorded. Audited `content.rejected`.                                                                                                                                                    |
| `POST /v1/studio/content/:id/regenerate` | `{ note }`                                                                                                                  | The next `generate-content` run rewrites the draft in place with the note in the prompt. Audited `content.regeneration_requested`.                                                                                                         |
| `POST /v1/studio/content/:id/archive`    | —                                                                                                                           | Readers stop seeing the item. Audited `content.archived`.                                                                                                                                                                                  |

A `Topic` is `{ id, name, freshnessHalfLifeHours, createdAt }`; names are trimmed, 1 to 60 characters, unique per user ignoring case (enforced by the database).

Every `/v1` route also answers:

- `400 validation_failed` for a body, query or path that does not match its schema (malformed JSON, unknown fields, a forged cursor), with `fieldErrors` naming each field;
- `413 payload_too_large` for a body over 16 KiB (64 KiB for `POST /v1/interactions`, which carries up to 100 queued actions). Each feature's router carries its own limit, so the limits hold wherever the API is mounted;
- `401` / `403` as for every signed route.

### Today (`src/today`)

The batch is built by the daily job (`apps/jobs`, `build-batch`), with one exception: a user who has never had a batch gets theirs built here, for their today, by the same `buildUserBatch` from `libs/batches` (LF-63, [decision 0007](../../docs/decisions/0007-batch-build-library.md)). A new user therefore reads straight after onboarding. Logged as `batch.first_build` with the outcome.

- **Which day.** `date` is the device's local day, so the app asks for the day the user is in. Without it, the server uses today in the user's stored time zone (`users.time_zone`, default `UTC`). A `date` more than one day from the user's today is refused with `400` (`fieldErrors.date`): every place on Earth is within a day of any other's date, so a real device always fits, but the route cannot be used to read other days.
- **Not ready.** No batch for that day: `no_sources` when the user follows no subject (the name predates LF-54 and is kept for installed apps), otherwise `not_built_yet` (the build runs an hour before the refresh time).
- **Cards** come in position order with everything the card draws: the item, its source (`id`, `name`, `type`), the chip topic, the enrichment's summary and tags (`null` and `[]` before enrichment), and the reason it is there.
- **Library cards** (LF-45) have `source: null`, `item.url: null` (they are read in the app) and `content` (`id`, `type`, `subject`, `difficulty`, `readTimeMinutes`, `cover`). `cover` (LF-62) is the item's art from `content_covers`, or `null` when it has none (the app then draws its subject's cover); a stored cover that fails `coverSchema` is sent as `null` rather than failing the batch. The title, read time and summary (the learning objective) are those of the latest published version, so an editor's correction reaches cards already served; an item archived since keeps the version that was served. A source card has `content: null`.
- **The topic on a card's chip** is the one ranking chose when the batch was built (`batch_items.topic_id`), never recomputed on read. When an item matches several of the user's topics, ranking prefers a topic named by the item's own tags over one its source is only filed under, then the topic the source lists first, then name, then id ([libs/ranking](../../libs/ranking/README.md#which-topic-shows-on-a-cards-chip)). A topic deleted later leaves the card without a chip (`topic: null`).
- **`decision`** is the latest `save` or `skip` on that card in this batch (by `occurredAt`, then arrival), or `null`; **`opened`** is true once an `open` was recorded on it. Actions outside the batch (`batchId: null`, such as from the saved list) do not change the card.

### Library (`src/library`)

- The Library is derived from the interactions log; nothing else stores it.
- **Saved** is a mark, not a stage: an item is saved when its latest `save`, `skip` or `unsave` is a `save`. `unsave` (sent with `batchId: null`) removes the mark, and a later `save` brings it back.
- **Stage** (`state` on each item): `done` if the item was ever finished (`done`); otherwise `read` if it was ever opened; otherwise `unread`. `lastOpenedAt` is the latest `open`.
- **Filters** (LF-58):
  - `unread`: the current batch's cards (the latest batch dated on or before the user's local today) not opened and not skipped, in batch order. It follows the batch: when the next batch arrives, the day before's unread cards drop out.
  - `read`: opened, not finished, any day; last opened first.
  - `saved`: saved, whatever the stage; last saved first.
  - `done`: finished, any day; last finished first.
  - `all`: everything above; most recent activity first.
- **Scope:** only library content is listed. Source items saved before LF-54 cannot be opened by the reader and are left out.
- **Pages:** keyset pages on (rank, item id), where the rank is what the filter sorts by. Every query filters on the caller's `user_id`.

### Interactions (`src/interactions`)

The PWA queues actions while offline and sends them together. Each carries an `id` the client generated, the idempotency key: an `id` this user already sent answers `duplicate` and the first version is kept, so a retried sync never records anything twice. Two users' ids never collide (the key is `(user_id, id)`).

- Every action must be on one of the user's items, and when it names a `batchId`, on a card of that batch. Otherwise the whole request is refused with `400 validation_failed`, naming each bad action (`fieldErrors["interactions.<n>.itemId"]` or `...batchId`), and nothing is stored. Another user's item or batch is answered exactly like an unknown one.
- `occurredAt` is when the user acted. One later than the moment the server receives it (a device clock running ahead) is stored as that moment, so no action is ever in the future; the database checks `occurred_at <= received_at`.
- Each request logs `interactions.recorded` with the counts.

### How a data route is built (the pattern later routes follow)

- **Feature folder** (`src/subjects`): `*-routes.ts` (thin Hono handlers: validate with the shared schema through `http/validation.ts`, call the service with `context.var.user.id`, shape the response), `*-service.ts` (application logic and the store interface it needs), `*-store.ts` (Kysely implementation; every query filters on `user_id`), and an integration test through the whole app on PGlite.
- **Current user**: `requireUser` (`src/users`) resolves the session's email to its `users` row, creating it on the first authorised request (insert-if-absent on the unique email, safe under concurrent first requests), and sets `context.var.user`. `/health`, `/auth/*` and `/me` never touch the database; `/ready` only runs `select 1`.
- **Errors**: the service throws `NotFoundError`, `ConflictError` or `InvalidInputError` (`src/common/domain-errors.ts`); the central handler in `src/http/errors.ts` is the one place they become the shared error shape. Uniqueness is left to the database and recognised with `isUniqueViolation` from `libs/db`, never checked first.
- **Pagination**: keyset, not offset. The cursor is the opaque base64url JSON of the last row's sort key (`src/common/cursor.ts`), validated against the list's own schema when it comes back; one extra row is read to know whether another page follows.

## Sign-in and authorisation

- Open to anyone (LF-61). Google is the only provider, through Auth.js (`@auth/core`). Sign-in is refused unless Google reports the account's email as verified; when `ALLOWED_EMAIL` is set, it must also equal it (case-insensitive). Each new email gets its own `users` row as a `reader`; editors are set by role in the database.
- The session is a stateless JWT, encrypted with `AUTH_SECRET`, in the cookie `__Secure-authjs.session-token`: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, 90 days. Reading `/auth/session` re-issues it with a fresh expiry. There are no session tables.
- Every route below the public ones goes through `requireSession`: no valid, unexpired session gives `401 unauthenticated`; with `ALLOWED_EMAIL` set, a valid session for another email gives `403 forbidden`. A blocked account (`users.blocked_at`, set with `npm run user:block`) gets `403 forbidden` on every data route.
- **Rate limit:** each user may make `REQUESTS_PER_MINUTE` (120) requests to the data routes per UTC minute; past that, `429 rate_limited` with `Retry-After`. Counters live in `request_counts`, since serverless instances share no memory; `build-batch` deletes those older than a day. Handlers read the caller from `context.var.identity`; the data routes also get `context.var.user` (the `users` row) and scope every query by its id. Tests prove a second user's session can neither see nor rename the first user's topics.
- Errors have one shape: `{ "error": { "type", "message", "requestId" } }`, with `requestId` equal to the `X-Request-Id` response header. The schema is in `libs/shared`.
- Refused sign-ins and requests are logged as JSON on standard output with the email masked (`o***@example.com`). Sign-in logs carry the `requestId` of the request that caused them, matching the `X-Request-Id` response header (set on `/auth/*` responses too).

Rotating `AUTH_SECRET` signs everyone out. To shut one person out, block their account; `DELETE /v1/me` deletes the caller's own account.
