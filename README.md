# Learning Feed

Less scrolling. More learning. Learning Feed helps people discover, understand and retain something valuable every day, without an endless feed. It writes its own short knowledge cards and deeper lessons, checks them and has an editor approve them, then serves each person a short, finite daily selection from the subjects they follow. What they save comes back later, so they keep it.

Status: **experiment**, building towards a beta ([direction](docs/decisions/0003-own-content-knowledge-platform.md)). The first version was a feed assembled from sources the user follows (RSS, YouTube, Hacker News); those stay supported alongside the library.

**Principles:** finite, not infinite · quality over quantity · personal relevance · understanding over headlines · retention over consumption · calm by design · trust through accuracy.

**Starting subjects:** Technology, Psychology, Science, Business and Economics. More are added as demand shows.

**Not now:** social features, user-generated content, comments, gamification, a chatbot per article, native apps.

## Requirements

- Node.js 24 LTS (`.nvmrc`; 22 or later works). With nvm: `nvm use`.
- npm 10 or later.
- Nothing else: there is no local database and no Docker. Tests run on PGlite (Postgres inside the test process); the one database is Neon ([decision](docs/decisions/0001-one-environment.md)).

## Setup

```sh
npm ci                 # installs dependencies and the pre-commit hook
cp .env.example .env.local   # only needed to run the API or a job by hand (the web app reads apps/web/.env.local)
npm run check          # lint, typecheck, test and build every project
```

## Commands

| Task                                       | Command                                                                          |
| ------------------------------------------ | -------------------------------------------------------------------------------- |
| Run the web app locally                    | `npx nx dev @learning-feed/web`                                                  |
| Lint / typecheck / test / build everything | `npm run lint` · `npm run typecheck` · `npm test` · `npm run build`              |
| End-to-end journeys (Playwright)           | `npm run e2e` (first time: `npx playwright install chromium`)                    |
| Only what a branch changed                 | `npm run affected`                                                               |
| Format / check formatting                  | `npm run format` · `npm run format:check`                                        |
| Scan for secrets                           | `npm run secrets:check`                                                          |
| Apply / revert the latest migration (Neon) | `npm run db:migrate` · `npm run db:migrate:down`                                 |
| Fetch every active source once (Neon)      | `npm run ingest`                                                                 |
| Summarise and tag new items once (Neon)    | `npm run enrich`                                                                 |
| Build every due daily batch once (Neon)    | `npm run build-batch`                                                            |
| Collect backlog reference pages (Neon)     | `npm run collect-sources` (reads each pending reference URL and stores its text) |
| Draft backlog cards and lessons (Gemini)   | `npm run generate-content` (needs `GEMINI_API_KEY`; drafts are never published)  |
| Export due backlog items for drafting      | `npm run content:export` (one request file per item in `content-work/`)          |
| Import drafts written outside the app      | `npm run content:import` (validated and checked; they wait for review)           |
| Add backlog concepts in bulk (Neon)        | `npm run content:backlog -- --file <path>` (same rules as the Studio form)       |
| Build the Vercel deployment locally        | `npm run vercel-build` (writes `.vercel/output`)                                 |

Nx caches results, so a second run of an unchanged project is instant.

## Layout

| Path                  | What                                                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `apps/web`            | Installable web app (Vite + React PWA) ([screens, offline, data layer](apps/web/README.md))                      |
| `apps/api`            | HTTP API (Hono), deployed as one Vercel Function under `/api` ([sign-in and routes](apps/api/README.md))         |
| `apps/jobs`           | Migrations, ingestion, enrichment and the daily batch build, run by GitHub Actions ([jobs](apps/jobs/README.md)) |
| `libs/db`             | Kysely schema, migrations, Neon connection, PGlite test helpers ([db](libs/db/README.md))                        |
| `libs/shared`         | zod schemas and types shared by the apps ([contracts](libs/shared/README.md))                                    |
| `libs/ranking`        | scoring and the daily batch pick, pure functions ([ranking](libs/ranking/README.md))                             |
| `tools/vercel-output` | builds the web app and the API and writes the Vercel deployment ([deploy runbook](docs/runbooks/deploy.md))      |

Apps may depend on libraries, never on each other (`apps/jobs` uses `libs/db`, `libs/ranking` and `libs/shared`); `libs/db` and `libs/ranking` depend only on `libs/shared`, which depends on nothing in the repo; `tools/vercel-output` imports no project and reads the builds from disk. ESLint enforces this (`@nx/enforce-module-boundaries`). Conventions for every change are in [AGENTS.md](AGENTS.md).

## Checks

- **Pre-commit** (husky + lint-staged): Prettier, ESLint on staged TypeScript, secretlint on staged files.
- **CI** (`.github/workflows/ci.yml`, every PR and push to `main`): format check; lint, typecheck, test and build for affected projects (database tests, migrations up and down included, run on PGlite); Playwright end-to-end journeys (with axe accessibility checks) for affected projects; `npm audit` at high severity; gitleaks secret scan over the full history.
- **Ingestion** (`.github/workflows/ingest.yml`, every three hours and on demand): migrates Neon to the latest schema, then fetches every active source. It needs the `DATABASE_URL` repository secret; without it each run ends green with a notice and does nothing. GitHub pauses schedules in a repository with no activity for 60 days; re-enable the workflow from the Actions tab if that happens.
- **Enrichment** (`.github/workflows/enrich.yml`, every three hours at :47 and on demand): migrates Neon, then gives up to 15 of each user's most promising new items (60 a day at most) a summary and topic tags with Gemini, falling back to the feed's own text when the free quota runs out. It needs the `DATABASE_URL` and `GEMINI_API_KEY` repository secrets (and optionally the `GEMINI_MODEL` repository variable); without either secret each run ends green with a notice and enriches nothing.
- **Daily batch** (`.github/workflows/batch.yml`, every hour at :07 and on demand): migrates Neon, then builds each user's batch for their day from two and a half hours before their refresh time, so it is ready at least an hour before even when GitHub starts the hourly run late (default 07:00 UTC, 10 cards), from enriched items or, before enrichment, on the sources' own topics. One batch per user per day; a rerun changes nothing. It needs the `DATABASE_URL` repository secret; without it each run ends green with a notice and builds nothing.

- **Migrate** (`.github/workflows/migrate.yml`, every push to `main` and on demand): applies pending migrations to Neon, the database half of a deploy. Run it by hand with direction `down` (and the confirmation text) to undo the latest migration. Pull requests never run it. Without the `DATABASE_URL` secret it ends green with a notice.

This repository is public. Secrets live only in `.env.local` (git-ignored) and in the hosting providers' settings.

## Deploy

Production is one Vercel project on the free Hobby plan, built from `main`; every pull request gets a preview ([decision](docs/decisions/0002-one-vercel-project.md)).

- **One origin.** The web app is served as static files at `/`, the API as one Node.js function under `/api` (`/api/v1/...`, `/api/auth/...`), so the session cookie stays first-party and no CORS is needed. `vercel.json` sets the build: `npm ci`, then `npm run vercel-build`, which writes `.vercel/output` (Build Output API).
- **Production** builds the web app against `/api`. Its environment variables, set in Vercel for Production only, are those the API needs: `DATABASE_URL` (Neon's pooled connection string), `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `ALLOWED_EMAIL`. Google's OAuth client allows the redirect URI `https://<production domain>/api/auth/callback/google`.
- **Previews** run the web app on the built-in example data, with no variables: one database means a preview must never read or write it, and Google sign-in cannot accept each preview's new address.
- **Migrations** run from GitHub Actions on the same push (`migrate.yml`), not in the Vercel build; they must work with the code that is running (AGENTS.md §9).
- **Health.** `GET /api/health` (liveness, no database) is public; `GET /api/ready` (readiness: the database answers within 3 seconds; 503 otherwise) needs the owner's session, because each call wakes Neon and a public one would let anyone spend the free plan's compute hours.
- **Free plans only**, none with a card on file: Vercel Hobby, Neon Free, GitHub Actions (free on a public repository), Gemini API free tier, Google sign-in. Past a limit each pauses or refuses; none bills.

Runbooks: [deploy and roll back](docs/runbooks/deploy.md), [restore the database](docs/runbooks/restore-database.md), [rotate keys](docs/runbooks/rotate-keys.md), [failed scheduled workflows](docs/runbooks/scheduled-workflows.md).

## Deferred while this is an experiment

Recorded here so moving to production is a checklist, not a rewrite (AGENTS.md §2):

- One environment only, Neon ([decision](docs/decisions/0001-one-environment.md)); a Neon branch is the next step when a safe place to try changes is needed. Previews therefore run on example data and cannot sign in.
- Strict ordering of migrations before the deploy: today both start on the same push and migrations must be backward compatible. Deploying from GitHub Actions after the migration (Vercel CLI and a token) would make the order strict.
- A Content-Security-Policy header (the other protective headers are set in `tools/vercel-output`).
- Backups beyond Neon Free's 6-hour restore window and its one manual snapshot.
- Structured logging, metrics, tracing and alerts.
- Performance budgets for page load and API latency.
- Container image build and image scanning (the app deploys to Vercel, not containers).
- API compatibility checks in CI (once there is a public API). Migrations already run up and down on PGlite in every CI run.
- Retention for `source_fetches` (one row per source per run, about eight a day each); prune once it matters.
- Enrichment: reading the linked article when a feed gives only a title (today the model, and the fallback, see just the title, and the fallback uses it as the summary); retention for `enrichment_quarantine` (only failed model answers, so few rows); a check that the free-tier quota covers the 60 requests a day once the key exists.
- A quarantine table for rejected feed entries; today they are counted on the fetch record and logged with the reason.
- Alerting on ingestion: a run where every source fails exits non-zero, so GitHub's failed-workflow email is the alert for now. The same holds for the batch build: a user whose batch fails makes the run exit non-zero.
- Batch settings: the batch size, refresh time and time zone are stored per user (defaults 10 cards, 07:00, `UTC`), but no API changes them yet; Onboarding's batch size choice stays on the device until a settings endpoint exists.
- Retention for `daily_batches`, `batch_items` and `interactions` (at most 30 cards a day, so small for years).
- Coverage thresholds.
- Rate limits on the public `/auth/*` routes (only one account can ever sign in; Auth.js' CSRF, state and PKCE checks already apply) and on the signed `/v1` routes (only the one allowed account reaches them; request bodies are capped at 16 KiB, 64 KiB for `POST /v1/interactions`).
- Idempotency keys on creates: a topic's name is unique per user, so a retried `POST /v1/topics` is answered `409` instead of creating a second topic. Resources without a natural key will need an `Idempotency-Key`.
- CORS: none configured, because the web app and API share one origin on Vercel. An explicit allow-list is needed if that changes.
- Rate limits on the public `GET /api/health`: it answers from the function alone, never querying Neon, so the most a flood can spend is Vercel Hobby's function invocations, which pause the project rather than bill. `GET /api/ready` is not public, so no anonymous request reaches the database.
- Rate limits on `POST /v1/sources`: it is behind sign-in for one account, and each call makes at most a few outbound requests with an 8-second deadline. Needs a shared store once there is more than one user.
- Postgres connections from serverless functions: the API opens a small `pg` pool (at most 5) per function instance, through Neon's pooled connection string; Neon's serverless driver is the next step if connections still run out.
- The batch size and the Done reflection stay on the device (no server setting or endpoint yet); actions the server refuses as invalid are kept on the device under `lf.outbox.rejected.v1` with no screen to review them.
- Web performance budget and code splitting by route (the bundle is about 115 kB gzipped).
