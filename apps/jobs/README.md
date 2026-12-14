# Jobs

Scheduled work for Learning Feed, as one small CLI: database migrations, the daily batch build and the content pipeline (collecting reference pages, drafting, importing and publishing cards and lessons). The batch build runs every 30 minutes as a scheduled Vercel Function (`src/vercel`, the `build-batch` schedule, LF-76), with GitHub Actions every hour as a backup ([batch.yml](../../.github/workflows/batch.yml) at :07). Source ingestion and enrichment were removed in LF-54 ([decision 0006](../../docs/decisions/0006-library-only.md)).

## Commands

```sh
npx nx build @learning-feed/jobs             # bundles src/main.ts to dist/main.js
node apps/jobs/dist/main.js migrate          # apply pending migrations
node apps/jobs/dist/main.js migrate:down     # revert the latest migration
node apps/jobs/dist/main.js build-batch      # build every user's batch that is due and missing
node apps/jobs/dist/main.js collect-sources  # read pending backlog reference pages
node apps/jobs/dist/main.js generate-content # draft due backlog items with Gemini
node apps/jobs/dist/main.js content-export [--dir content-work] [--limit 20]  # write due items as request files
node apps/jobs/dist/main.js content-import [--dir content-work]               # import answer files as drafts
node apps/jobs/dist/main.js content-backlog-import --file backlog.json      # add backlog concepts in bulk
node apps/jobs/dist/main.js content-auto-approve # publish waiting drafts whose checks passed
node apps/jobs/dist/main.js content-report   # log the editorial pipeline report and library coverage (LF-74)
node apps/jobs/dist/main.js cover-export [--dir content-work] [--limit 20]    # write items without a cover as cover requests
node apps/jobs/dist/main.js cover-import [--dir content-work]                 # store cover files (LF-62)
npx nx test @learning-feed/jobs
```

`npm run db:migrate`, `npm run db:migrate:down`, `npm run build-batch` and the `content:*` scripts at the repository root build first and read `.env.local`. Every command needs `DATABASE_URL`; `generate-content` also needs `GEMINI_API_KEY` and takes an optional `GEMINI_CONTENT_MODEL`. A command refuses to start (exit code 2) without valid configuration. `content-export` and `content-import` need only `DATABASE_URL` (the file contract and the loop are in [the content pipeline runbook](../../docs/runbooks/content-pipeline.md#drafting-outside-the-app)); an unknown option or a `--limit` outside 1–100 is a usage error (exit code 2). Exit code 1 means the run failed: a migration failed, the database was unreachable, every reference page failed, Gemini refused the request (bad key or model), a user's batch could not be built, an import met a file that is not an answer file, a cover import met a file outside the cover contract, or the run was stopped.

## Daily batch

Two triggers run the same work (`src/batches/hourly-batch-job.ts`: build the due batches, then clear old rate-limit counters):

- **Vercel Schedules** (LF-76), every 30 minutes: `src/vercel/scheduled-batch-build.ts`, bundled by `npm run build:vercel` (in `apps/jobs`) into `dist/vercel/index.cjs` and deployed by `tools/vercel-output` as the private function `_vercel/build-batch`. It accepts only a schedule run's CloudEvents headers (`ce-type: com.vercel.schedule.v1beta`) and answers `500` when a run fails, so Vercel's execution history shows it.
- **GitHub Actions** (`build-batch` command), every hour: the backup, which also applies migrations first.

`src/batches/run-batch-build.ts`, on [`libs/batches`](../../libs/batches/README.md): one fixed batch per user per local day, built before the user opens the app so Today is ready (and cached on the device) at their refresh time.

1. **When** (`batch-schedule.ts` in `libs/batches`, pure): each user has a daily pace (`pace_minutes`: 5, 10 or 15 minutes, which is 3, 5 or 8 ideas, `IDEAS_PER_PACE`), a refresh time (`refresh_minute_of_day`, default 07:00) and a time zone (`time_zone`, default `UTC`). A day's batch is due from its **build time, two and a half hours before the refresh time** (`BUILD_LEAD_MINUTES`), until that local day ends, so it is ready at least an hour before. The Vercel Schedule runs every 30 minutes and the workflow every hour; a skipped or failed run is caught up by the next one. Between local midnight and the build time nothing is built: yesterday is over, and today's batch is not due yet.
2. **Skip** a user whose due day already has a batch, who is blocked, or who follows no subject (Today then points them to Explore). A new user's first batch is usually already there: the API builds it when they first open Today (LF-63).
3. **Candidates** (`batch-store.ts` in `libs/batches`): up to 500 published cards and lessons in the subjects the user follows (`user_subjects`) that the user has never been served, with their current version and prerequisites. Archived content is never newly served. A version that breaks the content contract is logged (`batch.candidate_unusable`) and left out.
4. **Pick** with `selectLibraryCards` from `libs/ranking`: subjects take turns, easier and longer-published first, prerequisites before what builds on them, at most one lesson a day.
5. **Compose** (`compose-batch.ts` in `libs/batches`, pure): the first `size` picks at positions 1, 2, 3 …, each a `concept` card with the reason "New in <subject>". When the user's Unread (`loadUnreadPool`: served in an earlier batch, not finished, not saved, as in the Library) has more than `UNREAD_BACKLOG_LIMIT` (15) cards, half the places, rounded down, go to it instead, longest waiting first and after the new ideas, with the reason "Waiting in your Library" (LF-72); and up to a third of the places, rounded down, go first to revisits (`loadRevisitPool`, LF-73): cards first finished 3–14 days before, whose published version has a quick check, not revisited in the last 14 days, longest ago first, stored as `resurfaced` cards at the end with the reason "A quick look back"; places new ideas cannot fill go to it too. Those cards keep their `items` row, so the Library shows each once, and only content still published is served again. With nothing to show, no batch is stored (an empty batch would be final for the day) and the next run tries again.
6. **Store** the batch and its cards in one transaction, creating the user's `items` row (`origin = 'library'`) for each card in the same transaction, so content is served to a user once (decision 0004). The database allows one batch per user per day (`daily_batches_user_date_unique`) and the insert does nothing on a conflict, so a rerun or an overlapping run keeps the first batch exactly as it was and never makes a second.

One user's failure (say, a time zone the platform does not know) is logged as `batch.user_failed` and never stops the others, but the run exits 1 so it shows red. Logs: `batch.built` (date, size, cards, candidates, subjects), `batch.no_candidates`, `batch.run_finished` with the counts.

## Tests

The shared Gemini client (`src/gemini`) is tested against responses in `src/gemini/fixtures`, written in the documented Interactions and google.rpc error shapes, served by a fake `fetch`. Drafting uses a fake `DraftWriter` (`src/content/testing`). The batch build and the content pipeline run against PGlite, a real Postgres in the test process. No test touches the network.
