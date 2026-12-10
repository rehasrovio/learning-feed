# API

HTTP API for Learning Feed, built with [Hono](https://hono.dev). Deployed as one Vercel Function under `/api`, on the web app's own origin ([deploy runbook](../../docs/runbooks/deploy.md)).

## Run and test

```sh
npx nx test @learning-feed/api
npx nx build @learning-feed/api
npx nx run @learning-feed/api:build:vercel   # the Vercel Function: dist/vercel/index.cjs
```

`createAppFromEnvironment()` builds the app from environment variables (`AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `ALLOWED_EMAIL`, `DATABASE_URL`) and throws `ConfigError` when any is missing or invalid, so the API refuses to start half-configured. Variables are listed, with placeholders, in the repository's `.env.example`.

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
| anything else | signed | 404 for the allowed user; 401 otherwise, so paths are not revealed.                                                                                                                                                                                                                       |

### Data routes (`/v1`)

Request and response bodies are the schemas in `libs/shared` (`src/topics/topics-api.ts`, `src/sources/sources-api.ts`, `src/batches/today-api.ts`, `src/interactions/interactions-api.ts`), validated on the way in.

| Route                   | Body / query                                                                                              | Answers                                                                                                                                                                                                                                    |
| ----------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /v1/topics`        | `?limit=1..100` (default 20), `?cursor=<nextCursor>`                                                      | `200 { items: Topic[], nextCursor }`, in name order ignoring case. `nextCursor` is `null` on the last page.                                                                                                                                |
| `POST /v1/topics`       | `{ name, freshnessHalfLifeHours? }` (default 48)                                                          | `201 Topic`. `409 conflict` (with `fieldErrors.name`) when the user already has that name, ignoring case, so a retried create never doubles.                                                                                               |
| `PATCH /v1/topics/:id`  | `{ name }`                                                                                                | `200 Topic`. `404` when the user has no such topic (another user's topic is a 404 too); `409 conflict` when another of their topics has that name.                                                                                         |
| `GET /v1/sources`       | `?limit=1..100` (default 20), `?cursor=<nextCursor>`                                                      | `200 { items: SourceView[], nextCursor }`, newest first (keyset on the UUIDv7 id), each with its stats.                                                                                                                                    |
| `POST /v1/sources`      | `{ url, name?, weight?, topicIds? }`                                                                      | `201 SourceView`. The feed is found server-side; no feed gives `400` with the reason on `fieldErrors.url`; a feed already followed `409`.                                                                                                  |
| `PATCH /v1/sources/:id` | any of `{ name, weight, muted, topicIds }`                                                                | `200 SourceView`. `404` for an unknown or another user's source; `400` for a topic that is not the user's.                                                                                                                                 |
| `GET /v1/today`         | `?date=YYYY-MM-DD` (the device's day; optional)                                                           | `200 { status: 'ready', batch, cards }` or `200 { status: 'not_ready', batchDate, reason: 'no_sources' \| 'not_built_yet' }`. See Today below.                                                                                             |
| `POST /v1/interactions` | `{ interactions: [{ id, itemId, batchId, type, occurredAt }] }`, 1 to 100                                 | `200 { results: [{ id, status: 'recorded' \| 'duplicate' }] }`, in the order sent. See Interactions below.                                                                                                                                 |
| `GET /v1/settings`      | —                                                                                                         | `200 { batchSize, refreshMinuteOfDay, timeZone }`: the caller's batch settings (defaults 10, 420 = 07:00, `UTC`).                                                                                                                          |
| `PATCH /v1/settings`    | any of `{ batchSize: 10 \| 20 \| 30, refreshMinuteOfDay: 0–1439, timeZone: IANA name }`, at least one     | `200` with the settings after the change. An unknown time zone is refused on `fieldErrors.timeZone`, so the hourly batch build never meets one it cannot read.                                                                             |
| `GET /v1/me`            | —                                                                                                         | `200 { email, role }`, role `reader` or `editor` (LF-37).                                                                                                                                                                                  |
| `GET /v1/content`       | `?limit`, `?cursor`, `?subject=technology\|psychology\|science\|business-economics`, `?type=card\|lesson` | `200 { items: ContentSummary[], nextCursor }`: published library content, newest first. Shared by every user; drafts and archived items never appear (decision 0004).                                                                      |
| `GET /v1/content/:id`   | —                                                                                                         | `200 ContentDetail` (current published version, document, sources, related items, prerequisites) with `ETag` and `Cache-Control: private, no-cache`; `304` when `If-None-Match` matches. `404` for drafts, archived and unknown ids alike. |
| `/v1/studio/*`          | —                                                                                                         | Editors only (Content Studio, decision 0004): `403 forbidden` for readers, checked before any route is matched. Review routes arrive with LF-41.                                                                                           |

A `Topic` is `{ id, name, freshnessHalfLifeHours, createdAt }`; names are trimmed, 1 to 60 characters, unique per user ignoring case (enforced by the database).

Every `/v1` route also answers:

- `400 validation_failed` for a body, query or path that does not match its schema (malformed JSON, unknown fields, a forged cursor), with `fieldErrors` naming each field;
- `413 payload_too_large` for a body over 16 KiB (64 KiB for `POST /v1/interactions`, which carries up to 100 queued actions). Each feature's router carries its own limit, so the limits hold wherever the API is mounted;
- `401` / `403` as for every signed route.

### Today (`src/today`)

The batch is built by the daily job (`apps/jobs`, `build-batch`); this route only reads it.

- **Which day.** `date` is the device's local day, so the app asks for the day the user is in. Without it, the server uses today in the user's stored time zone (`users.time_zone`, default `UTC`). A `date` more than one day from the user's today is refused with `400` (`fieldErrors.date`): every place on Earth is within a day of any other's date, so a real device always fits, but the route cannot be used to read other days.
- **Not ready.** No batch for that day: `no_sources` when the user follows no source yet (show onboarding), otherwise `not_built_yet` (the build runs an hour before the refresh time).
- **Cards** come in position order with everything the card draws: the item, its source (`id`, `name`, `type`), the chip topic, the enrichment's summary and tags (`null` and `[]` before enrichment), and the reason it is there.
- **The topic on a card's chip** is the one ranking chose when the batch was built (`batch_items.topic_id`), never recomputed on read. When an item matches several of the user's topics, ranking prefers a topic named by the item's own tags over one its source is only filed under, then the topic the source lists first, then name, then id ([libs/ranking](../../libs/ranking/README.md#which-topic-shows-on-a-cards-chip)). A topic deleted later leaves the card without a chip (`topic: null`).
- **`decision`** is the latest `save` or `skip` on that card in this batch (by `occurredAt`, then arrival), or `null`; **`opened`** is true once an `open` was recorded on it. Actions outside the batch (`batchId: null`, such as from the saved list) do not change the card.

### Interactions (`src/interactions`)

The PWA queues actions while offline and sends them together. Each carries an `id` the client generated, the idempotency key: an `id` this user already sent answers `duplicate` and the first version is kept, so a retried sync never records anything twice. Two users' ids never collide (the key is `(user_id, id)`).

- Every action must be on one of the user's items, and when it names a `batchId`, on a card of that batch. Otherwise the whole request is refused with `400 validation_failed`, naming each bad action (`fieldErrors["interactions.<n>.itemId"]` or `...batchId`), and nothing is stored. Another user's item or batch is answered exactly like an unknown one.
- `occurredAt` is when the user acted. One later than the moment the server receives it (a device clock running ahead) is stored as that moment, so no action is ever in the future; the database checks `occurred_at <= received_at`.
- Each request logs `interactions.recorded` with the counts.

### How a data route is built (the pattern later routes follow)

- **Feature folder** (`src/topics`): `*-routes.ts` (thin Hono handlers: validate with the shared schema through `http/validation.ts`, call the service with `context.var.user.id`, shape the response), `*-service.ts` (application logic and the store interface it needs), `*-store.ts` (Kysely implementation; every query filters on `user_id`), and an integration test through the whole app on PGlite.
- **Current user**: `requireUser` (`src/users`) resolves the session's email to its `users` row, creating it on the first authorised request (insert-if-absent on the unique email, safe under concurrent first requests), and sets `context.var.user`. `/health`, `/auth/*` and `/me` never touch the database; `/ready` only runs `select 1`.
- **Errors**: the service throws `NotFoundError`, `ConflictError` or `InvalidInputError` (`src/common/domain-errors.ts`); the central handler in `src/http/errors.ts` is the one place they become the shared error shape. Uniqueness is left to the database and recognised with `isUniqueViolation` from `libs/db`, never checked first.
- **Pagination**: keyset, not offset. The cursor is the opaque base64url JSON of the last row's sort key (`src/common/cursor.ts`), validated against the list's own schema when it comes back; one extra row is read to know whether another page follows.

## Sign-in and authorisation

- One user. Google is the only provider, through Auth.js (`@auth/core`). Sign-in is refused unless Google reports the account's email as verified and it equals `ALLOWED_EMAIL` (case-insensitive).
- The session is a stateless JWT, encrypted with `AUTH_SECRET`, in the cookie `__Secure-authjs.session-token`: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, 90 days. Reading `/auth/session` re-issues it with a fresh expiry. There are no session tables.
- Every route below the public ones goes through `requireSession`: no valid, unexpired session gives `401 unauthenticated`; a valid session for another email (say, after `ALLOWED_EMAIL` changed) gives `403 forbidden`. Handlers read the caller from `context.var.identity`; the data routes also get `context.var.user` (the `users` row) and scope every query by its id. Tests prove a second user's session can neither see nor rename the first user's topics.
- Errors have one shape: `{ "error": { "type", "message", "requestId" } }`, with `requestId` equal to the `X-Request-Id` response header. The schema is in `libs/shared`.
- Refused sign-ins and requests are logged as JSON on standard output with the email masked (`o***@example.com`). Sign-in logs carry the `requestId` of the request that caused them, matching the `X-Request-Id` response header (set on `/auth/*` responses too).

Rotating `AUTH_SECRET` signs everyone out, which for one user is the way to revoke a session.

## Sources (`src/sources`)

| File                                     | What                                                                                          |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| `sources-routes.ts`                      | Thin handlers: validate, call the service, shape the response (the view and fetch-error text) |
| `sources-service.ts`                     | Add (detect, then store), change, list with activity; defines the `SourcesStore` interface    |
| `sources-store.ts`                       | `SourcesStore` on Postgres: the only database access, every query scoped by `user_id`         |
| `feed-detection/detect-feed.ts`          | Pasted URL → `{ type, url, name }`, or a reason the user can act on; owns the deadline        |
| `feed-detection/guarded-page-fetcher.ts` | The outbound HTTP client: size cap, redirects, and the address policy at each hop             |

**Feed detection.** Any `news.ycombinator.com` link becomes the Hacker News front page source (no request). A YouTube channel (`/channel/UC…`, `/@handle`, `/c/…`, `/user/…` or its feed URL) becomes `https://www.youtube.com/feeds/videos.xml?channel_id=…`; for handles the id is read from the channel page. A URL whose content type or first tag says RSS/Atom is taken as is. An HTML page is searched for `<link rel="alternate" type="application/rss+xml|application/atom+xml">`, and the first of up to three that parses wins. The feed is always read once, to prove it parses and to take its title as the default name. Failures are `validation_failed` with the reason on the `url` field: private address, unreachable (timeout, error status, too large), no feed linked, not a feed, a YouTube link that is not a channel, or a channel page without an id. A feed already followed answers `409 conflict`. A feed is stored at the address it answered from after redirects (a YouTube channel at its canonical feed URL), so the `http://` or an old address of a followed feed also answers `409`. Bodies are decoded in the encoding named by a byte order mark, the `Content-Type` charset, the XML declaration or `<meta charset>`, else UTF-8 (`decodeText` in `@learning-feed/shared/network`). Names from feed titles are cut to 200 characters without splitting one.

**Outbound requests (SSRF guard).** Pasting a URL makes the server send a request, so `createGuardedPageFetcher` only reaches public addresses on ports 80 and 443 (the address policy in `@learning-feed/shared/network`, which the ingestion job applies too). IP literals are checked before connecting; host names are resolved by a `lookup` given to Node's socket, which refuses the connection if any address is private, loopback, link-local (cloud metadata), carrier-grade NAT, multicast, reserved, documentation, unique-local or NAT64. Because the check runs on the very addresses the socket connects to, DNS rebinding cannot slip past it, and every redirect hop is checked again. Each detection has one 8-second deadline, started by `detectFeed` before its first request and shared by every page, feed link and redirect it reads (an HTML page and up to three announced feeds, or a channel page and its feed), so one `POST /v1/sources` waits at most 8 seconds for other sites. Each read has at most 5 redirects and a 3 MB body cap (after decompression). Logs carry the host, never the full pasted URL.

**Stats.** All counts cover the last `SOURCE_STATS_WINDOW_DAYS` (30) days. `itemsLast30Days` counts the source's items by `fetched_at`. `shownLast30Days` counts the cards from its items in the user's batches by the batch's `generated_at` (a card per batch). `savedLast30Days` and `skippedLast30Days` count the source's items with a `save` / `skip` interaction by `occurred_at`, each item once however often the action was sent. `lastFetchedAt` and `lastFetchError` come from its latest `source_fetches` row. Four queries per page (topics, item counts, latest fetches, and one for shown / saved / skipped that stacks cards and actions and counts them per source), never one per source; every one filters by `user_id`.

**Weight and mute** are the `sources.weight` and `sources.muted` columns: ingestion skips muted sources, and `libs/ranking` drops muted sources and multiplies scores by weight when the daily batch is built (LF-5).
