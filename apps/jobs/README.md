# Jobs

Scheduled work for Learning Feed, as one small CLI: database migrations and source ingestion. GitHub Actions runs it every three hours ([.github/workflows/ingest.yml](../../.github/workflows/ingest.yml)).

## Commands

```sh
npx nx build @learning-feed/jobs             # bundles src/main.ts to dist/main.js
node apps/jobs/dist/main.js migrate          # apply pending migrations
node apps/jobs/dist/main.js migrate:down     # revert the latest migration
node apps/jobs/dist/main.js ingest           # fetch every active source once
npx nx test @learning-feed/jobs
```

`npm run db:migrate`, `npm run db:migrate:down` and `npm run ingest` at the repository root build first and read `.env.local`. Every command needs `DATABASE_URL` and refuses to start (exit code 2) without a valid one. Exit code 1 means the run failed: a migration failed, the database was unreachable, every source failed, or the run was stopped.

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

## Tests

Fetchers are tested against recorded responses in `src/ingestion/fetchers/fixtures` (kept byte-for-byte, so Prettier skips that folder), served by a fake `fetch`. Ingestion runs against PGlite, a real Postgres in the test process. No test touches the network.
