# Runbook: deploy and roll back

Learning Feed runs as **one Vercel project on the Hobby plan** ([decision 0002](../decisions/0002-one-vercel-project.md)): the web app as static files at `/`, and the API as one Node.js function under `/api`, on the same origin. The database is the single Neon project ([decision 0001](../decisions/0001-one-environment.md)).

## How a change reaches production

1. A pull request gets a **preview deployment** from Vercel (a comment on the PR links it). Previews run the web app on the built-in example data: they never read or write the database (see [Previews](#previews)).
2. Merging to `main` starts two things at once:
   - Vercel builds and deploys **production** (`npm run vercel-build`, from `vercel.json`). A failed build never replaces the live deployment.
   - GitHub Actions runs [`migrate.yml`](../../.github/workflows/migrate.yml), which applies pending migrations to Neon.
3. Either may finish first, so every migration must work with the code already running (expand now, contract in a later release; AGENTS.md §9). A change that needs a new column ships the migration in one pull request and the code that uses it in the next.

## What the build does

`npm run vercel-build` runs `tools/vercel-output`:

1. builds the web app with `VITE_API_BASE_URL=/api` for production, or empty (example data) for anything else, chosen from Vercel's `VERCEL_ENV`;
2. bundles the API into one file, `apps/api/dist/vercel/index.cjs` (`vite build --mode vercel`);
3. writes `.vercel/output` ([Build Output API v3](https://vercel.com/docs/build-output-api)): `static/` (the web app), `functions/api.func/` (the API on `nodejs24.x`, at most 30 s per request), `functions/_vercel/build-batch.func/` (the scheduled batch build, private, at most 300 s per run, LF-76) and `config.json` (routing, headers and the `build-batch` schedule every 30 minutes; see [scheduled-workflows.md](scheduled-workflows.md#daily-batch-on-vercel-build-batch-schedule-every-30-minutes)).

Routing: files first; any other `/api/...` path to the API function; any other path without a file extension to `index.html`; everything else 404. Every response carries `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: strict-origin-when-cross-origin`. Hashed bundles under `/assets/` are cached for a year; everything else uses Vercel's default (`max-age=0, must-revalidate`), so a new service worker is picked up on the next open.

To see exactly what will be deployed: `npm run vercel-build`, then look in `.vercel/output` (git-ignored). With `VERCEL_ENV=production` the web app is built against `/api`.

## Production settings

Project settings in Vercel (only the owner sets these; values never go in the repository):

| Setting                                     | Value                                                                                                          |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Framework preset / build / install / output | Taken from `vercel.json` (`framework: null`, `npm ci`, `npm run vercel-build`); the output is `.vercel/output` |
| Root directory                              | The repository root                                                                                            |
| Function region (Settings > Functions)      | The Vercel region nearest the Neon project's region                                                            |
| Environment variables, **Production only**  | `DATABASE_URL`, `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, optional `ALLOWED_EMAIL`                |

`DATABASE_URL` on Vercel is Neon's **pooled** connection string (the host with `-pooler`), because many short-lived function instances each open their own small pool. The GitHub Actions secret `DATABASE_URL` is the **direct** string (no `-pooler`): migrations and the jobs hold one session for minutes, which Neon's transaction-mode pooler is not for. The pooler also refuses a `statement_timeout` startup option, so on a pooled string the API relies on the client-side query timeout instead. The API refuses to start when any variable is missing or invalid: every `/api` request then fails and the logs show `ConfigError` with the variable names (never their values).

Google's OAuth client lists one authorised redirect URI: `https://<production domain>/api/auth/callback/google`.

## Previews

- **No database.** There is one database, production's. A preview is built on the example data, and no variable is set for the Preview environment, so its API cannot start and cannot touch Neon. Migrations run only from `main` (`migrate.yml`), never from a pull request.
- **No sign-in.** Google accepts only redirect URIs registered in advance, and every preview has its own address, so a preview cannot sign in. Check sign-in on production after the merge.
- Previews are protected by Vercel Authentication (the Hobby default): only the project's owner, signed in to Vercel, can open them.

## Check a deployment

```sh
curl -sS https://<production domain>/api/health   # {"status":"ok"}: the function runs
```

Then, signed in to the app in the browser, open `https://<production domain>/api/ready`: `{"status":"ready",...}` means the database answers in 3 s. It needs the session cookie (without one it answers `401`), because each call wakes Neon and a public one would let anyone spend the free plan's compute hours. It answers `503 {"status":"not_ready","checks":{"database":"failed"|"timed_out"}}` when Neon is unreachable or slow; the reason is in the function logs as `readiness.not_ready` with the request id. Point any uptime check at `/api/health`, which never touches the database.

Then open the app, sign in, and see Today load.

## Roll back

**The code** ([Instant Rollback](https://vercel.com/docs/instant-rollback)): Vercel dashboard > the project > Production Deployment tile > **Instant Rollback** > confirm. On Hobby this goes back to the previous production deployment only. It takes seconds and does not rebuild.

After a rollback Vercel stops promoting new pushes to `main` automatically. Once the fix is merged and its deployment is ready, undo the rollback: the production tile > **Manage** > pick the new deployment > **Confirm**.

**The database**: a rolled-back deployment runs against the current schema, which is fine as long as migrations were backward compatible. To undo the latest migration as well: GitHub > Actions > **Migrate** > Run workflow > direction `down`, confirm `undo the latest migration`. A down migration drops what its up migration added, data included; when data is at stake, restore instead ([restore-database.md](restore-database.md)).

Or from a terminal, with the URL in `.env.local`: `npm run db:migrate:down`.

## Re-run migrations

GitHub > Actions > **Migrate** > Run workflow > direction `up`. Running it again changes nothing when nothing is pending.

## Free-plan limits to keep in mind

- Vercel Hobby: 1,000,000 function invocations, 4 active CPU-hours, 100 GB fast data transfer a month; 100 deployments a day. Past a limit the feature pauses for up to 30 days; nothing is billed ([Hobby plan](https://vercel.com/docs/plans/hobby)). No card is on file, so nothing can be.
- Runtime logs are kept for 1 hour on Hobby: read them soon after a failure.
