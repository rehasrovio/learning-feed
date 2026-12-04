# API

HTTP API for Learning Feed, built with [Hono](https://hono.dev). Deployed as Vercel functions from LF-9.

## Run and test

```sh
npx nx test @learning-feed/api
npx nx build @learning-feed/api
```

`createAppFromEnvironment()` builds the app from environment variables (`AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `ALLOWED_EMAIL`, `DATABASE_URL`) and throws `ConfigError` when any is missing or invalid, so the API refuses to start half-configured. Variables are listed, with placeholders, in the repository's `.env.example`.

Tests never connect to Neon: `createApp` takes the database as a dependency, and the tests pass a fresh, migrated PGlite (`@learning-feed/db/testing`).

## Routes

| Route         | Access | What                                                                                                     |
| ------------- | ------ | -------------------------------------------------------------------------------------------------------- |
| `GET /health` | public | Liveness check; never touches the database.                                                              |
| `/auth/*`     | public | Auth.js: `/auth/signin/google`, `/auth/callback/google`, `/auth/session`, `/auth/signout`, `/auth/csrf`. |
| `GET /me`     | signed | The email of the current session.                                                                        |
| `/v1/*`       | signed | Versioned data routes, below. Each acts only on the signed-in user's own rows.                           |
| anything else | signed | 404 for the allowed user; 401 otherwise, so paths are not revealed.                                      |

### Data routes (`/v1`)

Request and response bodies are the schemas in `libs/shared` (`src/topics/topics-api.ts`, `src/sources/sources-api.ts`), validated on the way in.

| Route                   | Body / query                                         | Answers                                                                                                                                            |
| ----------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/topics`        | `?limit=1..100` (default 20), `?cursor=<nextCursor>` | `200 { items: Topic[], nextCursor }`, in name order ignoring case. `nextCursor` is `null` on the last page.                                        |
| `POST /v1/topics`       | `{ name, freshnessHalfLifeHours? }` (default 48)     | `201 Topic`. `409 conflict` (with `fieldErrors.name`) when the user already has that name, ignoring case, so a retried create never doubles.       |
| `PATCH /v1/topics/:id`  | `{ name }`                                           | `200 Topic`. `404` when the user has no such topic (another user's topic is a 404 too); `409 conflict` when another of their topics has that name. |
| `GET /v1/sources`       | `?limit=1..100` (default 20), `?cursor=<nextCursor>` | `200 { items: SourceView[], nextCursor }`, newest first (keyset on the UUIDv7 id), each with its stats.                                            |
| `POST /v1/sources`      | `{ url, name?, weight?, topicIds? }`                 | `201 SourceView`. The feed is found server-side; no feed gives `400` with the reason on `fieldErrors.url`; a feed already followed `409`.          |
| `PATCH /v1/sources/:id` | any of `{ name, weight, muted, topicIds }`           | `200 SourceView`. `404` for an unknown or another user's source; `400` for a topic that is not the user's.                                         |

A `Topic` is `{ id, name, freshnessHalfLifeHours, createdAt }`; names are trimmed, 1 to 60 characters, unique per user ignoring case (enforced by the database).

Every `/v1` route also answers:

- `400 validation_failed` for a body, query or path that does not match its schema (malformed JSON, unknown fields, a forged cursor), with `fieldErrors` naming each field;
- `413 payload_too_large` for a body over 16 KiB;
- `401` / `403` as for every signed route.

### How a data route is built (the pattern later routes follow)

- **Feature folder** (`src/topics`): `*-routes.ts` (thin Hono handlers: validate with the shared schema through `http/validation.ts`, call the service with `context.var.user.id`, shape the response), `*-service.ts` (application logic and the store interface it needs), `*-store.ts` (Kysely implementation; every query filters on `user_id`), and an integration test through the whole app on PGlite.
- **Current user**: `requireUser` (`src/users`) resolves the session's email to its `users` row, creating it on the first authorised request (insert-if-absent on the unique email, safe under concurrent first requests), and sets `context.var.user`. `/health`, `/auth/*` and `/me` never touch the database.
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
| `feed-detection/address-policy.ts`       | Which addresses and ports may be fetched                                                      |

**Feed detection.** Any `news.ycombinator.com` link becomes the Hacker News front page source (no request). A YouTube channel (`/channel/UC…`, `/@handle`, `/c/…`, `/user/…` or its feed URL) becomes `https://www.youtube.com/feeds/videos.xml?channel_id=…`; for handles the id is read from the channel page. A URL whose content type or first tag says RSS/Atom is taken as is. An HTML page is searched for `<link rel="alternate" type="application/rss+xml|application/atom+xml">`, and the first of up to three that parses wins. The feed is always read once, to prove it parses and to take its title as the default name. Failures are `validation_failed` with the reason on the `url` field: private address, unreachable (timeout, error status, too large), no feed linked, not a feed, a YouTube link that is not a channel, or a channel page without an id. A feed already followed answers `409 conflict`.

**Outbound requests (SSRF guard).** Pasting a URL makes the server send a request, so `createGuardedPageFetcher` only reaches public addresses on ports 80 and 443. IP literals are checked before connecting; host names are resolved by a `lookup` given to Node's socket, which refuses the connection if any address is private, loopback, link-local (cloud metadata), carrier-grade NAT, multicast, reserved, documentation, unique-local or NAT64. Because the check runs on the very addresses the socket connects to, DNS rebinding cannot slip past it, and every redirect hop is checked again. Each detection has one 8-second deadline, started by `detectFeed` before its first request and shared by every page, feed link and redirect it reads (an HTML page and up to three announced feeds, or a channel page and its feed), so one `POST /v1/sources` waits at most 8 seconds for other sites. Each read has at most 5 redirects and a 3 MB body cap (after decompression). Logs carry the host, never the full pasted URL.

**Stats.** `itemsLast30Days` counts the source's items by `fetched_at`; `lastFetchedAt` and `lastFetchError` come from its latest `source_fetches` row. `savedLast30Days` is `null` until interactions are stored (LF-5). Three queries per page, never one per source.

**Weight and mute** are the `sources.weight` and `sources.muted` columns: ingestion skips muted sources, and `libs/ranking` drops muted sources and multiplies scores by weight when the daily batch is built (LF-5).
