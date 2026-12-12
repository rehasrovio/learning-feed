# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Saves survive a brief connection drop, and app failures reach the logs (LF-65): the web app sends a request that could not reach the server again, twice with jittered waits, when repeating it is safe (never a POST or an `If-Match` edit, never after a timeout). A request that finally fails is reported to the new `POST /v1/client-errors`, which logs it as `client.request_failed` with the caller's id. Prompted by an onboarding save on an iPhone that never left the device.
- New content comes with its cover (LF-64): the drafting instruction asks for one and the answer schema has an optional `cover`; an imported or Gemini draft with a valid cover stores it in `content_covers`, credited to the writer. A cover that breaks `coverSchema` is dropped and logged (`content.cover_dropped`); the draft is still saved. The prompt version is now `draft-v3`.
- Card covers (LF-62): slow abstract art above each library card's title on Today, after the design's Cover card (a 320 ms fade-in, the title rising after it; still with reduced motion). A cover is data validated by `coverSchema` in `libs/shared` (shapes, the palette, motions of at most 12 px and 18–48 s spins) and drawn as SVG. Covers live in the new `content_covers` table (migration `20261213120000_content_covers`), come with `GET /v1/today` as `content.cover`, and are drafted with `content:cover-export` / `content:cover-import`. Content without one shows its subject's cover.

### Changed

- Today's card actions in the editorial style (LF-66): one quiet row after the design canvas, a filled "Read this" (or "Open" for a link card), a square bookmark for Save, and a "…" button (`More options`, `aria-expanded`) that holds More like this and Skip; Escape or a tap elsewhere closes it. Covers now show their whole drawing in the wide Today frame (`meet`, the cover's own ground filling the sides) and no longer shrink to a strip.
- A new user reads straight after onboarding (LF-63): `GET /v1/today` builds the first batch of a user who never had one, for their today, with the same code as the hourly job. That code moved from `apps/jobs/src/batches` to the new `libs/batches` (`scope:batches`, decision 0007), which the API and the jobs both use.
- Anyone with a Google account can sign in (LF-61). `ALLOWED_EMAIL` is now optional: set, sign-in stays limited to that account; unset or empty, any Google account with a verified email may sign in and starts as a reader. Migration `20261213090000_open_sign_in` adds `users.blocked_at` and `request_counts` (rolling back drops both). The data routes refuse blocked accounts (`npm run user:block` / `user:unblock`, audited) and allow 120 requests a minute per user (`429 rate_limited` with `Retry-After`). `DELETE /v1/me` deletes the caller's account and all its data, audited without the email; Explore gains an Account section with Delete my account and links to the new `/privacy.html` and `/terms.html` pages, which the sign-in screens link too. Runbook: `docs/runbooks/open-sign-in.md`.
- The Library shows where every card stands (LF-58): Unread is today's batch not opened yet (it follows the batch and empties when the next one arrives), Read is opened but not finished, Saved is everything saved whatever its stage, and Done is finished. Before, the Library listed only saved items, so cards seemed to vanish once opened or after Finish. `GET /v1/library` gains `state=saved`; `state=unread` now means the current batch's unopened cards (it was "saved, never opened"), and each item carries `saved` with `savedAt` null when not saved. Only the web app uses this route, and both deploy together. Done's "worth revisiting" now looks through the oldest saves for one never opened.
- New look, "Quiet Editorial" (LF-56): a cream canvas with a deep green accent, Source Serif 4 for content and Inter for the interface (self-hosted), new icons, tiles and segmented controls in place of plain checkboxes and radios, and a green app icon. The Subjects tab is now Explore. After Save, "Saved to Library" offers Undo, which records `unsave` and puts the card back.

### Fixed

- The installed app now picks up new versions on its own (LF-55). It looks for one each time it comes back to the screen and hourly while open, and switches (one reload) only while in the background or before anything was tapped, so nobody loses their place. Before, a resumed app could keep running an old version until it was fully closed twice.

### Added

- Done leads into the Library (LF-21): Done lists the titles saved today and offers at most one older unread saved item worth revisiting (waiting more than three days), with one Open action. `GET /v1/library` gains `order=newest|oldest` (default `newest`, backward compatible). The first page of each Library view is kept on the device, so the Library and Done show offline.

- Library screen (LF-20): the Library tab lists saved cards and lessons by Unread, Read, Done or All, with "Show older" instead of endless scrolling. Opening an item records an `open` outside any batch and reads it in the reader, where Done finishes it and "Remove from Library" removes it. Actions work offline through the outbox and show in the list at once. The placeholder screen is gone.

- Library API (LF-19): `GET /v1/library?state=unread|read|done|all` lists the caller's saved library cards and lessons, newest saved first, paginated. Each item's state is derived from the interactions log. New interaction `unsave` (migration `20261212200000_interaction_unsave`; rolling back keeps existing rows) removes an item, and a later `save` restores it. `done` and `unsave` are accepted with `batchId: null`. Fixtures `libraryItemFixtures` and `libraryResponseFixtures`; test helper `insertTestLibraryItem`.

- Reader (LF-46): library cards and lessons are read in the app. A card shows its objective, explanation, example, takeaway and sources; a lesson goes section by section, then its questions with answers on request. Prerequisites and related content open within the reader, with Back. Opening a library card records `open`; finishing it records the new `done` interaction (migration `20261212150000_interaction_done`, which widens the `interactions.type` check; rolling back keeps existing `done` rows). The last 30 opened pieces are kept on the device for offline reading. The fixture batch gains a sixth card, from the library.

### Removed

- External sources (LF-54, [decision 0006](docs/decisions/0006-library-only.md)). The library is now the only source of cards.
  - Gone: the `ingest` and `enrich` jobs and their workflows; `GET`/`POST`/`PATCH /v1/sources` and `/v1/topics`, with their shared request schemas and fixtures; the Sources tab; and source ranking in `libs/ranking`.
  - The batch build serves only published library content in the followed subjects.
  - Onboarding asks for subjects and the batch size. The Subjects tab holds the subject picker and the batch settings.
  - `GET /v1/today` still reads source cards in batches built before this change. `no_sources` now means the user follows no subject.
  - The source tables and their data are kept.

### Changed

- Automatic approval (LF-53, [decision 0005](docs/decisions/0005-automatic-approval.md)): a draft that passes every blocking check is published as soon as it is saved, by Gemini or by `content:import`, with an `approved` review without an editor and audit events `content.auto_approved` and `content.published`. `npm run content:auto-approve` publishes the drafts that were waiting. The Studio's publish code moved to `publishDraft` in `libs/db`, shared with the jobs.

### Added

- Subject picker (LF-45, part 3): the Sources screen has "Subjects you follow", above the batch settings, saved through `PUT /v1/subjects`, so a reader can turn on library content in their daily batch. Today without subjects or sources now points there.
- Library content in the daily batch (LF-45, part 2): the batch build serves published cards and lessons from the subjects a user follows, mixed with source cards (library first, at least half the batch when there are sources), each piece once per user, prerequisites first, at most one lesson a day. A user who follows subjects but no source gets a batch too. `GET /v1/today` cards may now come from the library: `source` and `item.url` are `null`, and `content` says which card or lesson it is; the Today screen shows a library card with its subject and read time.
- Library items and followed subjects (LF-45, part 1):
  - migration `20261212120000_library_items_and_followed_subjects`: `items` gains `origin` (`source` or `library`), `content_item_id` and `content_version_id`, with a check that each row has exactly one shape and a rule that a user gets each piece of content once (decision 0004); new table `user_subjects`;
  - `GET` and `PUT /v1/subjects` read and replace the subjects the caller follows (`followedSubjectsSchema` in `libs/shared`);
  - `insertTestPublishedContent` in `@learning-feed/db/testing`.

  Source-only queries (batch candidates, enrichment, source stats, Today) now filter on `origin = 'source'`. Nothing serves library content yet.

- Bulk backlog (LF-52): `npm run content:backlog -- --file <path>` adds many backlog items from a JSON file, each validated and created exactly as the Studio's "Add a concept" form does (`addBacklogItem`, now in `libs/db` and shared with the API). Concepts that already have that type are skipped, so a rerun is safe.
- Drafting outside the app (LF-49):
  - `npm run content:export` writes each backlog item due for a draft to a request file (instruction, sources, answer schema);
  - any writer saves an answer file beside it;
  - `npm run content:import` puts each answer through the same validation, automated checks and review queue as a Gemini draft, refusing answers to inputs that changed since the export.

  The draft prompt moved to `apps/jobs/src/content/draft-prompt.ts`, shared by every provider.

- Content pipeline operations (LF-44):
  - `content.yml` runs collection and drafting hourly, and on demand from the Actions tab;
  - `npm run content-report` logs the approval, correction and duplicate rates (`apps/jobs/src/content/content-report.ts`);
  - runbook `docs/runbooks/content-pipeline.md` covers writing the library.
- Content Studio screen (LF-42): a Studio tab for editors only, loaded as its own chunk and left out of the service worker precache, so readers never download it. It has:
  - the queue with state and subject filters;
  - an "Add a concept" form;
  - a review view: the draft editor with field-level errors, the automated check results, the sources with each claim's quote highlighted, and the history;
  - approve and archive behind a confirmation, reject with a reason, and send back for a rewrite with a note.

  A stale edit offers to reload. On fixtures the caller is an editor, and adding a concept writes a fixture draft at once. Playwright journey: add, edit, approve, published.

- Content Studio review API (LF-41): editor-only `/v1/studio` routes:
  - the queue (paginated, by review state or backlog, published, archived) and an item's full review detail;
  - draft edits with `If-Match` (a stale ETag answers 409), which re-run the automated checks;
  - approve, which publishes the next immutable version and is refused while a blocking check fails;
  - reject (reason required), regenerate (a note that `generate-content` adds to the prompt, prompt `draft-v2`, as it rewrites the draft in place), and archive.

  Every action is audited. Migration `20261210170000_draft_review_state` adds `content_versions.review_state` and `regeneration_note`.

- Automated content checks (LF-40): `checkDraft` in `libs/shared/src/content/quality.ts` runs pure, deterministic checks on every draft. Blocking: schema and lengths, sources listed with collected text, each claim's quote found in its source (case, whitespace, quotes and dashes normalised), and near-duplicates of existing content (word Jaccard ≥ 0.75). Warning: Flesch–Kincaid grade above the difficulty's ceiling. Flag: medical, legal or personal-finance wording. `generate-content` sends a blocked draft back for regeneration (quarantined run) and saves a passing one with its report in `content_version_checks` (migration `20261210160000_content_version_checks`).
- Draft generation (LF-39): `npm run generate-content` asks Gemini (`GEMINI_CONTENT_MODEL`, default `gemini-3.8-flash`) for a card or lesson for each backlog item whose references are collected. The answer schema is derived from the zod contracts, and every claim carries its source and an exact quote. Valid answers are saved as unpublished drafts; invalid ones are quarantined with the reason. Runs are unique per item, prompt version (`draft-v1`) and input hash, and are retried at most three times. The Gemini transport is now shared by enrichment and generation (`apps/jobs/src/gemini/gemini-client.ts`). Migration `20261210150000_generation_run_attempts`.
- Concept backlog and source collection (LF-38): `POST /v1/studio/backlog` (editors) adds a card or lesson to write with 1–5 reference URLs; `npm run collect-sources` reads each pending reference through the guarded HTTP client, keeps the page's readable text (article, else main, else body; at least 500 characters) as a content source, links URLs already stored without fetching again, and records failures with a reason (retried up to three times, an hour apart). Migration `20261210140000_content_references`; at most one card and one lesson per concept.
- Reader content API (LF-43): `GET /v1/content` (published cards and lessons, newest first, filtered by subject or type, paginated) and `GET /v1/content/:id` (current published version with sources, related items and prerequisites, `ETag` and `304`). Drafts and archived items answer 404 like unknown ids.
- Editor role and audit trail (LF-37): `users.role` (`reader` by default; the existing owner account becomes `editor`), `GET /v1/me` with the caller's role, an editor-only guard on `/v1/studio/*` (readers get 403), and an append-only `audit_events` table with a store for editorial actions.
- Content library tables (LF-36), migration `20261210120000_content_library`: subjects (seeded with the four starting subjects), concepts, content items, versions, sources, relationships, reviews and generation runs, with no `user_id` (decision 0004). Published versions cannot be changed or deleted (database trigger); each item has at most one draft. A content library store in the API creates concepts, items, sources and drafts, and publishes a draft as the next version (a retried publish changes nothing).
- Content contracts in `libs/shared` (LF-35): zod schemas and types for the shared library (subjects, concepts, cards, lessons, sources, claims with quotes, versions and relationships); reading time derived from word count at 238 words a minute; example cards and lessons for the four starting subjects under `@learning-feed/shared/fixtures`.
- Product direction recorded (LF-18): Learning Feed becomes a knowledge platform built on its own reviewed cards and lessons ([decision 0003](docs/decisions/0003-own-content-knowledge-platform.md)), with one shared, versioned content library whose items reach each user as an `items` row ([decision 0004](docs/decisions/0004-content-library-data-model.md)). README and AGENTS.md product sections updated.
- Batch settings saved on the server (LF-12): `GET` and `PATCH /v1/settings` for batch size, refresh time and time zone; Onboarding saves the batch size and the device's time zone, and the Sources screen has a "Your daily batch" form. Before this the server built every batch with 10 cards at 07:00 UTC.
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
- The fixed daily batch (LF-5): migration `20261204200000_daily_batches` adds per-user batch settings to `users` (`batch_size` 10/20/30, `refresh_minute_of_day`, `time_zone`; defaults 10, 07:00, UTC), `daily_batches` (at most one per user per local day, enforced by the database), `batch_items` (the cards in order, each with its reason, chip topic and score) and `interactions` (save, skip, open, more like this; keyed by the client's id per user).
- The `build-batch` jobs command and the hourly `batch.yml` workflow: each user's batch is built an hour before their refresh time, in their time zone, from items of the last 7 days not shown before, ranked by `libs/ranking` (enrichment tags when present, the source's own topics otherwise). Rerunning, or two runs at once, never changes a built batch or adds a second one. Skips with a notice until the `DATABASE_URL` secret is set. `npm run build-batch`.
- `GET /v1/today` (LF-10's Today contract): the user's batch for the device's day (`date`, at most a day from the user's own today) with every card's item, source, chip topic, summary, tags, reason, latest save or skip and whether it was opened; or `not_ready` with `no_sources` or `not_built_yet`.
- `POST /v1/interactions` (LF-10's interactions contract): records up to 100 queued actions at once, answering `recorded` or `duplicate` per action; an action on an item or batch that is not the user's refuses the request with the bad fields named; an `occurredAt` in the future is stored as the time it arrived. Bodies up to 64 KiB.
- Local time helpers in `libs/shared` (`timeZoneSchema`, `localTimeAt`, `localDateAt`, `addDays`, `zonedTimeToUtc`) on the platform's `Intl` time zone data, with property-based tests.
- `insertTestItem` in `@learning-feed/db/testing`, and a `weight` option on `insertTestSource`.
- Deployment on Vercel (LF-9): one Hobby project serving the web app as static files and the API as one Node.js function under `/api`, on one origin. `npm run vercel-build` (`tools/vercel-output`, set as the build command in `vercel.json`) builds the web app (against `/api` for production, on the example data for previews), bundles the API into one file, and writes the Build Output API directory with routing, protective headers (HSTS, `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`) and long caching for hashed assets. Decision record `docs/decisions/0002-one-vercel-project.md`.
- `GET /ready`, a readiness check for the signed-in owner (a public one would let anyone wake Neon and spend the free compute hours): `200 ready` when the database answers `select 1` within 3 seconds, otherwise `503 not_ready` with `failed` or `timed_out` (the reason is logged, not returned). `readinessResponseSchema` in `libs/shared`.
- GitHub Actions workflow `migrate.yml`: applies pending migrations to Neon on every push to `main`, and by hand undoes the latest one (with a typed confirmation). Pull requests never run it; it skips with a notice until the `DATABASE_URL` secret is set.
- Runbooks in `docs/runbooks/`: deploy and roll back, restore the database (Neon instant restore within the free plan's 6-hour window), rotate keys (`AUTH_SECRET`, Google client secret, Gemini key, Neon password), and what to do when a scheduled workflow fails.
- Per-source shown, saved and skipped counts (LF-8): `sourceStatsSchema` gains `shownLast30Days` (cards from the source in batches built in the last 30 days) and `skippedLast30Days`, and `savedLast30Days` is now filled; `SOURCE_STATS_WINDOW_DAYS` names the window. `GET /v1/sources` counts them in one query per page from `batch_items` and `interactions`, scoped by user, and the Sources tab shows Fetched, Shown, Saved and Skipped under "Last 30 days".
- An end-to-end test (PGlite) that weight and mute changed on a source change the next daily batch: a higher weight leads the batch and earns more cards, a lower one fewer, a muted source has no cards until it is unmuted, and today's batch stays as built.
- `@learning-feed/shared/network`, a Node-only entry point shared by the API and the jobs: the address policy (moved from `apps/api`), `refuseTarget`, and `decodeText`, which decodes a body in the encoding named by a byte order mark, the `Content-Type` charset, the XML declaration or `<meta charset>`, else UTF-8. `truncateText` in `libs/shared` cuts text to a length without splitting a character.

### Changed

- `content.yml` drafts with Gemini only when the `CONTENT_DRAFTING` repository variable is `gemini`; collection and the report run without it (LF-49).
- The default Gemini model is `gemini-3.5-flash-lite` (LF-4): on the first live run `gemini-3.8-flash` hung or answered 503 for the free-tier key, while Flash-Lite answered in about a second.
- Enrichment asks Gemini for the `low` thinking level instead of `minimal`, which `gemini-3.8-flash` refuses with HTTP 400 and which stopped the first live run (LF-4); the output limit is 2,048 tokens so the model's thinking fits.
- Go-live hardening (LF-13): a pooled Neon connection no longer sends `statement_timeout`, which the pooler refuses; `migrate.yml` refuses to run from any branch but `main`; every response, including a 404 outside `/api`, carries a request id; the outbox no longer drops or wrongly warns about queued actions when the app remounts or storage fails once; a signed-in account that is not allowed sees its own screen with "Sign in with another account"; the batch build reads items without their raw payload; and the daily batch opens two and a half hours before the refresh time so a late hourly run still finishes an hour early.

- The API needs `DATABASE_URL` and refuses to start without it.
- Validation failures from the API carry `fieldErrors` naming each refused field.
- Auth.js sign-in logs carry the request id, and `/auth/*` responses now carry the `X-Request-Id` header like every other response.
- `sourceStatsSchema.savedLast30Days` may be `null`, meaning saves are not counted yet (until interactions are stored), instead of forcing a made-up zero.
- The web app's screens scroll inside the shell above the tab bar, so the bar never covers content.
- The device's onboarding record (`lf.onboarding.v1`) no longer keeps starter source ids, since the sources are stored on the server; older records still read. The service worker no longer answers navigations to API paths (`/auth/`, `/v1/`, `/api/`) with the app shell, so sign-in reaches the server when the API shares the app's origin.
- Postgres `date` values are read as `YYYY-MM-DD` text on Neon and PGlite, instead of a `Date` at local midnight that shifted the day outside UTC.
- The enrichment job's candidate reading is shared with the batch build (`apps/jobs/src/candidates`); its behaviour is unchanged.
- `createApp` takes an optional `basePath` and mounts every route below it, Auth.js included (its callback becomes `<basePath>/auth/callback/google`). Body size limits are attached to each feature's router instead of matching an exact path, so `POST /v1/interactions` keeps its 64 KiB limit under `/api`.
- `/health` answers with `Cache-Control: no-store`.
- The service worker also lets navigations to `/api` itself and to `/ready` reach the server.
- Feed detection stores a feed at the address it answered from after redirects, so pasting the `http://` or an old address of a feed already followed answers `409` instead of adding it twice. YouTube channels keep their canonical feed URL.
- Feed detection and ingestion decode feeds and pages in their declared encoding instead of always as UTF-8, so titles of ISO-8859-1 and Windows-1252 feeds keep their accents.
- Source names taken from long feed titles, and fetch error texts, are cut without splitting a character.
- The ingestion HTTP client follows redirects itself and applies the same address policy as the API to the first request and every redirect: only http(s) on ports 80 and 443 to hosts whose every address is public. A refused target is recorded as a `network` failure with the reason and is not retried.

### Removed

- `docker-compose.yml` and the `db:up` / `db:down` scripts: Neon is the only database and tests run on PGlite (decision 0001).
