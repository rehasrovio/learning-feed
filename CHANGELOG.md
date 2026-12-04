# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Nx workspace on npm workspaces with `apps/web`, `apps/api` and `libs/shared`, strict TypeScript, ESLint with module boundaries, Prettier and Vitest.
- API liveness endpoint `GET /health`, with its response schema shared through `libs/shared`.
- An `.env.example` template.
- Pre-commit hook (format, lint, secret scan) and GitHub Actions CI (format, lint, typecheck, test, build, dependency audit, secret scan).
- Shared domain contracts in `libs/shared` (LF-10): zod schemas and derived types for Topic, Source, Item, Enrichment, Batch and BatchCard, and Interaction; request and response bodies for `GET /today`, `GET/POST/PATCH /sources` and `POST /interactions`; the shared pagination convention and error response shape; and named example fixtures under `@learning-feed/shared/fixtures`.
- Single-user Google sign-in for the API through Auth.js (`/auth/*`): only `ALLOWED_EMAIL`, verified by Google, can sign in; the session is a stateless encrypted JWT in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie that lasts 90 days.
- Server-side authorisation on every API route except `/health` and `/auth/*`: 401 without a valid session, 403 for a session of another email. `GET /me` returns the signed-in email.
- The API answers every error in the shared error format from one central handler, with an `X-Request-Id` header on every response; `meResponseSchema` added to `libs/shared`.
- API configuration (`AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `ALLOWED_EMAIL`) validated at startup; listed in `.env.example`.
- Ranking library `libs/ranking` (LF-5, first part): a pure score (source weight × topic match × exponential freshness decay with the topic's half-life) and `selectBatch`, which picks a batch of 10, 20 or 30 cards best first with a fair per-source cap, deterministic tie-breaks, the chip topic and a "why it is here" reason on every card. Covered by property-based tests (fast-check). The daily build job and its tables follow once ingestion and enrichment land.
- Database layer `libs/db` (LF-3): Kysely table types; the first migration `20261204120000_initial_schema` creating `users`, `topics`, `sources`, `source_topics`, `items`, `item_topics` and `source_fetches` (every table with `user_id`, UUIDv7 ids, UTC timestamps); a migrator with up and down; a Neon connection; and PGlite helpers so database tests run on real Postgres in-process.
- Scheduled ingestion `apps/jobs` (LF-3): fetchers for RSS/Atom feeds, YouTube channel feeds and the Hacker News front page (stories with 100 points or more), each request with a timeout and bounded retries with backoff and jitter. Items are stored once per user, with the raw entry kept as received; duplicates by entry id (scoped to its source, since feeds reuse short guids), canonical URL or content hash are skipped. Entries the database could not store (a canonical URL over 2,048 characters, a NUL character) are rejected and logged with a reason. Every fetch is recorded, a broken source with its reason (including data the database refuses), and never stops the others.
- GitHub Actions workflow `ingest.yml`: every three hours, migrates Neon and runs ingestion; skips with a notice until the `DATABASE_URL` secret is set.
- `npm run db:migrate`, `npm run db:migrate:down` and `npm run ingest`.
- Decision record `docs/decisions/0001-one-environment.md`.
- Web app screens on the LF-10 fixtures (LF-7): first-run Onboarding (3 to 5 topics, starter sources, batch size 10/20/30, add to home screen), Today (one card at a time with source, topic, age and why it is here; Save, Skip, More like this, Open; swipe and keyboard controls; a progress bar that turns into Finish on the last card) and Done (read and saved counts, one optional reflection, two exits). Library and Sources tabs are labelled placeholders.
- Installable PWA: web manifest, icons, and a Workbox service worker that precaches the app shell. Today's batch, progress through it, and every action are kept on the device, so the app opens instantly and works offline; actions wait in a bounded outbox with idempotency keys until the API can receive them.
- A data-layer interface (`FeedSource`, TanStack Query hooks) with the fixtures as its only implementation, and a `SessionClient` interface for sliding the session later.
- Enrichment (LF-4): migration `20261204160000_item_enrichments` adds `item_enrichments` (one summary and up to 8 tags per item, `ai` or `extractive`, the model named for `ai`) and `enrichment_quarantine` (model answers that failed validation, with a reason). The `enrich` jobs command pre-ranks each user's unenriched items from the last 72 hours with the batch score from `libs/ranking`, takes up to 15 per run and 60 per day, and asks Gemini (`GEMINI_MODEL`, default `gemini-3.8-flash`, through the Interactions API with a timeout, bounded retries on 429/5xx with backoff, and paced requests) for a two-sentence summary and tags, preferring the user's topic names. Answers are validated against the shared Enrichment schema; an invalid one is quarantined and the item gets the extractive fallback (the feed's first sentences and its categories). A used-up quota switches the rest of the run to the fallback without failing it; an unavailable model leaves the rest for the next run; a refused key or model fails the run. Each item is enriched once.
- GitHub Actions workflow `enrich.yml`: every three hours, migrates Neon and runs enrichment; skips with a notice until both the `DATABASE_URL` and `GEMINI_API_KEY` secrets are set. `npm run enrich`; `GEMINI_API_KEY` and `GEMINI_MODEL` in `.env.example`.
- Playwright end-to-end journeys (open, swipe through, Done; offline; keyboard; dark mode) with axe accessibility checks, run in CI.
- Topics API (LF-11), the first data routes, under the versioned prefix `/v1`: `GET /v1/topics` (paginated with an opaque keyset cursor, name order ignoring case), `POST /v1/topics` (name and optional `freshnessHalfLifeHours`, default 48) and `PATCH /v1/topics/:id` (rename). Names are unique per user ignoring case; a taken name is answered `409 conflict`, an unknown or another user's topic `404`. Bodies over 16 KiB are refused with `413`.
- Topics API bodies in `libs/shared` (`topicViewSchema`, `listTopicsQuerySchema`, `listTopicsResponseSchema`, `createTopicRequestSchema`, `updateTopicRequestSchema` and their responses) with fixtures.
- The API resolves the signed-in email to its `users` row, creating it on the first authorised request to a data route, and scopes every query by that user's id.
- `isUniqueViolation` in `libs/db`, so data access turns a unique-constraint race into a domain error.
- Sources API (LF-8): `GET /v1/sources` (newest first, cursor-paginated, with items in the last 30 days, the last fetch and its error per source), `POST /v1/sources` (add from a pasted URL) and `PATCH /v1/sources/:id` (weight 1–5, muted, name, topics). Authorised and scoped by `user_id`; another user's source answers 404; no feed answers 400 with the reason on `fieldErrors.url`; a feed already followed answers 409.
- Feed detection for pasted URLs: RSS/Atom by content type or first tag, `<link rel="alternate">` on HTML pages, YouTube channels (`/channel/UC…`, `/@handle`, `/c/…`, `/user/…`) resolved to their `/feeds/videos.xml?channel_id=` feed, and Hacker News links to the front page source. Clear reasons when there is no feed.
- An outbound HTTP client for detection that only reaches public addresses on ports 80 and 443, checked on the resolved addresses at connect time and at every redirect (SSRF guard), with one 8-second deadline for the whole detection (the pasted page and every feed it tries), at most 5 redirects and a 3 MB body cap.
- Sources screen in the web app, replacing the placeholder: each source's type, host, weight, mute switch, item count, last fetch and fetch error; add by URL with errors next to the field; loading, empty and error states; "Show more sources" pages. Runs on the fixtures until the app is wired to the API.
- The web app can talk to the API (LF-7): an HTTP implementation of its data layer for `GET /v1/today`, `GET`/`POST /v1/topics`, `GET`/`POST`/`PATCH /v1/sources` and `POST /v1/interactions`, chosen at build time by `VITE_API_BASE_URL` (unset: the fixtures, as before). Every answer is validated with the shared schemas; failures are told apart as refused, signed out, offline or unexpected (with the request id), and every request has a 15-second timeout.
- Queued actions are sent to the server when the app opens, right after each action and when the device comes back online, with their client ids as idempotency keys. Actions the server refuses as invalid are kept aside on the device with the reason instead of blocking the queue.
- The app renews the 90-day session on every open (`GET /auth/session`) and shows a signed-out screen with a "Sign in with Google" link when the server says the session is gone; queued actions stay on the device until then.
- Onboarding stores the picks on the server: picked suggested topics are created through `POST /v1/topics` and approved starter sources added through `POST /v1/sources`, safely retried after a partial failure. Topics the user already has are offered too.
- A topic picker on the Sources tab's add form, from the user's topics, files a new source under them.

### Changed

- The API needs `DATABASE_URL` and refuses to start without it.
- Validation failures from the API carry `fieldErrors` naming each refused field.
- Auth.js sign-in logs carry the request id, and `/auth/*` responses now carry the `X-Request-Id` header like every other response.
- `sourceStatsSchema.savedLast30Days` may be `null`, meaning saves are not counted yet (until interactions are stored), instead of forcing a made-up zero.
- The web app's screens scroll inside the shell above the tab bar, so the bar never covers content.
- The device's onboarding record (`lf.onboarding.v1`) no longer keeps starter source ids, since the sources are stored on the server; older records still read. The service worker no longer answers navigations to API paths (`/auth/`, `/v1/`, `/api/`) with the app shell, so sign-in reaches the server when the API shares the app's origin.

### Removed

- `docker-compose.yml` and the `db:up` / `db:down` scripts: Neon is the only database and tests run on PGlite (decision 0001).
