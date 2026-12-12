# Jobs

Scheduled work for Learning Feed, as one small CLI: database migrations, source ingestion, enrichment and the daily batch build. GitHub Actions runs ingestion and enrichment every three hours ([ingest.yml](../../.github/workflows/ingest.yml) at :17, [enrich.yml](../../.github/workflows/enrich.yml) at :47) and the batch build every hour ([batch.yml](../../.github/workflows/batch.yml) at :07).

## Commands

```sh
npx nx build @learning-feed/jobs             # bundles src/main.ts to dist/main.js
node apps/jobs/dist/main.js migrate          # apply pending migrations
node apps/jobs/dist/main.js migrate:down     # revert the latest migration
node apps/jobs/dist/main.js ingest           # fetch every active source once
node apps/jobs/dist/main.js enrich           # summarise and tag the most promising new items
node apps/jobs/dist/main.js build-batch      # build every user's batch that is due and missing
node apps/jobs/dist/main.js collect-sources  # read pending backlog reference pages
node apps/jobs/dist/main.js generate-content # draft due backlog items with Gemini
node apps/jobs/dist/main.js content-export [--dir content-work] [--limit 20]  # write due items as request files
node apps/jobs/dist/main.js content-import [--dir content-work]               # import answer files as drafts
node apps/jobs/dist/main.js content-backlog-import --file backlog.json      # add backlog concepts in bulk
node apps/jobs/dist/main.js content-auto-approve # publish waiting drafts whose checks passed
node apps/jobs/dist/main.js content-report   # log the editorial pipeline report
npx nx test @learning-feed/jobs
```

`npm run db:migrate`, `npm run db:migrate:down`, `npm run ingest`, `npm run enrich` and `npm run build-batch` at the repository root build first and read `.env.local`. Every command needs `DATABASE_URL`; `enrich` also needs `GEMINI_API_KEY` and takes an optional `GEMINI_MODEL`. A command refuses to start (exit code 2) without valid configuration. `content-export` and `content-import` need only `DATABASE_URL` (the file contract and the loop are in [the content pipeline runbook](../../docs/runbooks/content-pipeline.md#drafting-outside-the-app)); an unknown option or a `--limit` outside 1–100 is a usage error (exit code 2). Exit code 1 means the run failed: a migration failed, the database was unreachable, every source failed, Gemini refused the request (bad key or model), a user's batch could not be built, an import met a file that is not an answer file, or the run was stopped.

## Ingestion

Organised by feature: `src/sources` (which sources to fetch) and `src/ingestion` (fetchers, validation, storage, the run).

1. Read the active (not muted) sources of every user, 100 at a time.
2. Fetch up to four at once. Each source has a two-minute deadline; each HTTP request has a 10-second timeout and up to three attempts with exponential backoff and full jitter. Only timeouts, network errors, 429 and 5xx are retried. The client follows at most 5 redirects itself, and the first request and every redirect must pass the API's address policy (`@learning-feed/shared/network`): http(s) on ports 80 and 443 to a host whose every resolved address is public, so a feed cannot redirect the runner to its cloud metadata service or a private network. A refused target is recorded as a `network` failure with the reason and not retried. (The name is resolved for the check and again by `fetch`, so a rebinding DNS server is not caught here; the API's fetcher checks inside the socket's lookup.) Bodies are decoded in the encoding the `Content-Type` charset or the feed's XML declaration names, else UTF-8.
   - **RSS / Atom** (`rss`): the feed at the source's URL.
   - **YouTube** (`youtube`): the channel's Atom feed, `https://www.youtube.com/feeds/videos.xml?channel_id=…`.
   - **Hacker News** (`hn`): the public API (`hacker-news.firebaseio.com/v0`), the top 30 stories, keeping those with at least 100 points.
3. Validate every entry against the shared Item contract (`libs/shared`). An entry without a link or title is rejected and logged with the reason; the others are kept.
4. Store new items with the raw entry exactly as received (the `<item>`/`<entry>` text, or the item's JSON). Duplicates, by the source's own entry id, the canonical URL (tracking parameters and fragment removed) or the content hash (title and text), are skipped by the database's unique constraints.
5. Record the fetch in `source_fetches`: counts on success, a `failure_reason` (`timeout`, `network`, `http_status`, `too_large`, `invalid_feed`, `cancelled`, `unexpected`) and a message on failure. A broken source never stops the others.

Rerunning is always safe. Logs are JSON lines on standard output with `sourceId` and `userId`; feed URLs are not logged, since a private feed URL can carry a token.

## Enrichment

`src/enrichment`: each candidate item gets a short summary and topic tags once, stored in `item_enrichments` so nothing is computed when the feed is read.

1. For each user, count the enrichments of the last 24 hours. Up to 15 items per run and 60 per day (`RUN_ENRICHMENT_LIMIT`, `DAILY_ENRICHMENT_LIMIT`).
2. **Pre-rank** (`candidates.ts`): read up to 500 of the user's items fetched in the last 72 hours, from sources that are not muted, with no enrichment yet; check them against the shared contracts; score them with the batch's own `scoreCandidate` (libs/ranking: source weight × topic match × freshness); take the best.
3. **Summarize** (`summarizer.ts`, the interface; `gemini/`, the adapter): send the title, kind, the feed's own text (RSS `description` / `content:encoded`, Atom `summary` / `content`, YouTube `media:description`, Hacker News `text`; HTML removed, at most 4,000 characters) and the user's topic names as preferred tags. Nothing private is sent. Gemini is called through the [Interactions API](https://aistudio.google.com/api-reference/interactions) with a JSON response schema, `store: false`, a 30-second timeout, up to three attempts with exponential backoff and full jitter on 429, 408, 5xx, timeouts and network errors (honouring Google's retry delay up to 60 s), and at least 6 s between requests to stay under the free tier's per-minute limit.
4. **Validate** (`model-answer.ts`): the answer must be JSON that the shared `enrichmentSchema` accepts (summary 1–600 characters; at most 8 tags, each words, digits and `+ # . -`, no repeats; tags are lower-cased). Anything else goes to `enrichment_quarantine` with a reason (`empty_answer`, `not_json`, `schema_mismatch`), the detail and the answer as received, and the item gets the extractive fallback.
5. **Fallback** (`extractive-summary.ts`): the feed text's first sentence or two (about 280 characters), or the title when there is no text; tags from the feed's own categories that are valid tags.
6. **Store** with `ON CONFLICT DO NOTHING` on the item id, so overlapping runs never enrich an item twice.

| Gemini says                                       | What happens                                                                  | Run      |
| ------------------------------------------------- | ----------------------------------------------------------------------------- | -------- |
| A valid answer                                    | Stored as `ai`, with the model's name                                         | succeeds |
| An invalid answer                                 | Quarantined with the reason; the item gets the fallback                       | succeeds |
| 429 after retries, or a daily quota               | This item and the rest of the run get the fallback; Gemini is not asked again | succeeds |
| 5xx, timeouts, network errors after retries       | Nothing stored for this item and the rest; the next run picks them up         | succeeds |
| Another 4xx (bad key, unknown model, bad request) | Nothing stored; logged as `jobs.failed`                                       | fails    |

The model is `GEMINI_MODEL`, default `gemini-3.5-flash-lite`, a free-tier Flash-Lite model that answers a summary in about a second (on the first live run the larger `gemini-3.8-flash` hung or answered 503 "high demand" for free-tier keys, and Gemini 2.5 models are closed to new users). When Google retires it, set the `GEMINI_MODEL` repository variable to another model code from https://aistudio.google.com/docs/models; no code change. The key belongs to an AI Studio project without billing, so running out of quota stops requests rather than costing money.

Logs: `enrichment.item_enriched` (method, model, tag count, duration), `enrichment.answer_quarantined`, `enrichment.model_quota_exhausted`, `enrichment.model_unavailable`, `enrichment.daily_limit_reached`, and `enrichment.run_finished` with the counts. The API key is never logged.

## Daily batch

`src/batches`: one fixed batch per user per local day, built before the user opens the app so Today is ready (and cached on the device) at their refresh time.

1. **When** (`batch-schedule.ts`, pure): each user has a batch size (10, 20 or 30), a refresh time (`refresh_minute_of_day`, default 07:00) and a time zone (`time_zone`, default `UTC`). A day's batch is due from its **build time, one hour before the refresh time** (`BUILD_LEAD_MINUTES`), until that local day ends. The workflow runs every hour, so the batch is built within the hour before the refresh time; a run GitHub skips is caught up by the next one. Between local midnight and the build time nothing is built: yesterday is over, and today's batch is not due yet.
2. **Skip** a user whose due day already has a batch, or who follows no source and no subject (Today then shows onboarding).
3. **Candidates** (`batch-store.ts`): up to 500 of the user's items fetched in the last 7 days, from sources that are not muted, never shown in an earlier batch, with their enrichment tags. An item without an enrichment has no tags and is matched on its source's own topics, so a batch still builds before (or without) enrichment. Rows that break the shared contracts are logged (`batch.candidate_unusable`) and left out.
   **Library candidates** (LF-45): up to 500 published cards and lessons in the subjects the user follows (`user_subjects`) that the user has never been served, with their current version and prerequisites. Archived content is never newly served.
4. **Rank** with `selectBatch` from `libs/ranking`: source weight × topic match × freshness, muted sources dropped, no source over its fair share, each card with its reason and chip topic. **Pick library content** with `selectLibraryCards`: subjects take turns, easier and longer-published first, prerequisites before what builds on them, at most one lesson a day.
5. **Mix** (`compose-batch.ts`, pure): library and source cards take turns, library first. With sources, library content gets half the places (`LIBRARY_SHARE_WITH_SOURCES`, rounded up); without, all of them; either kind fills places the other cannot. Library cards are `concept` cards with the reason "New in <subject>". With nothing to show, no batch is stored (an empty batch would be final for the day) and the next run tries again.
6. **Store** the batch and its cards in one transaction, creating the user's `items` row (`origin = 'library'`) for each library card in the same transaction, so content is served to a user once (decision 0004). The database allows one batch per user per day (`daily_batches_user_date_unique`) and the insert does nothing on a conflict, so a rerun or an overlapping run keeps the first batch exactly as it was and never makes a second.

One user's failure (say, a time zone the platform does not know) is logged as `batch.user_failed` and never stops the others, but the run exits 1 so it shows red. Logs: `batch.built` (date, size, cards, library cards, candidates, library candidates, sources, how many were enriched), `batch.no_candidates`, `batch.run_finished` with the counts.

## Tests

Fetchers are tested against recorded responses in `src/ingestion/fetchers/fixtures` (kept byte-for-byte, so Prettier skips that folder), served by a fake `fetch`. The Gemini adapter is tested against responses in `src/enrichment/gemini/fixtures`, written by hand in the documented Interactions and google.rpc error shapes (to be replaced by captured ones once the key exists). The enrichment run uses a fake `Summarizer` (`src/enrichment/testing`). Ingestion, enrichment and the batch build run against PGlite, a real Postgres in the test process. No test touches the network.
