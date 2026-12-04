# Jobs

Scheduled work for Learning Feed, as one small CLI: database migrations, source ingestion and enrichment. GitHub Actions runs it every three hours ([ingest.yml](../../.github/workflows/ingest.yml) at :17, [enrich.yml](../../.github/workflows/enrich.yml) at :47).

## Commands

```sh
npx nx build @learning-feed/jobs             # bundles src/main.ts to dist/main.js
node apps/jobs/dist/main.js migrate          # apply pending migrations
node apps/jobs/dist/main.js migrate:down     # revert the latest migration
node apps/jobs/dist/main.js ingest           # fetch every active source once
node apps/jobs/dist/main.js enrich           # summarise and tag the most promising new items
npx nx test @learning-feed/jobs
```

`npm run db:migrate`, `npm run db:migrate:down`, `npm run ingest` and `npm run enrich` at the repository root build first and read `.env.local`. Every command needs `DATABASE_URL`; `enrich` also needs `GEMINI_API_KEY` and takes an optional `GEMINI_MODEL`. A command refuses to start (exit code 2) without valid configuration. Exit code 1 means the run failed: a migration failed, the database was unreachable, every source failed, Gemini refused the request (bad key or model), or the run was stopped.

## Ingestion

Organised by feature: `src/sources` (which sources to fetch) and `src/ingestion` (fetchers, validation, storage, the run).

1. Read the active (not muted) sources of every user, 100 at a time.
2. Fetch up to four at once. Each source has a two-minute deadline; each HTTP request has a 10-second timeout and up to three attempts with exponential backoff and full jitter. Only timeouts, network errors, 429 and 5xx are retried.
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

The model is `GEMINI_MODEL`, default `gemini-3.8-flash`, the current stable Flash model on Google's free tier when this was written (Gemini 2.5 models are deprecated). When Google retires it, set the `GEMINI_MODEL` repository variable to another model code from https://aistudio.google.com/docs/models; no code change. The key belongs to an AI Studio project without billing, so running out of quota stops requests rather than costing money.

Logs: `enrichment.item_enriched` (method, model, tag count, duration), `enrichment.answer_quarantined`, `enrichment.model_quota_exhausted`, `enrichment.model_unavailable`, `enrichment.daily_limit_reached`, and `enrichment.run_finished` with the counts. The API key is never logged.

## Tests

Fetchers are tested against recorded responses in `src/ingestion/fetchers/fixtures` (kept byte-for-byte, so Prettier skips that folder), served by a fake `fetch`. The Gemini adapter is tested against responses in `src/enrichment/gemini/fixtures`, written by hand in the documented Interactions and google.rpc error shapes (to be replaced by captured ones once the key exists). The enrichment run uses a fake `Summarizer` (`src/enrichment/testing`). Ingestion and enrichment run against PGlite, a real Postgres in the test process. No test touches the network.
