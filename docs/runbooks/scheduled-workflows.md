# Runbook: when a scheduled workflow fails

The jobs run on GitHub Actions (free on a public repository), from `apps/jobs`. Each workflow first checks its secrets: without them it ends **green with a notice** and does nothing, so a missing secret never shows as a failure. Every run applies pending migrations before its job. A red run means the job ran and failed; GitHub emails the person who last changed a workflow's schedule when its scheduled run fails.

GitHub turns schedules off in a public repository after 60 days without a commit; re-enable them from the workflow's page (**Enable workflow**).

To investigate: GitHub > Actions > the run > the failed step. Logs are JSON lines; the last one is usually `jobs.failed` with the reason. Exit code 2 means the configuration was invalid, 1 that the run failed. Every job is safe to rerun: **Re-run jobs**, or **Run workflow** for a fresh run.

## Content (`content.yml`, every hour at :37)

Collects the reference pages of backlog items (`collect-sources`), drafts up to ten items whose pages are in (`generate-content`, only when the `CONTENT_DRAFTING` repository variable is `gemini`), and logs the pipeline report and library coverage (`content-report`). Nothing is published here; drafts wait in the Studio. With Gemini drafting off, drafts are imported by hand ([content-pipeline.md](content-pipeline.md#drafting-outside-the-app)).

- **Fails when** Gemini refuses the request (bad key, unknown model), every reference in the run failed, migrations fail, or the database is unreachable. A used-up quota or an unavailable model does **not** fail it: the remaining items wait for the next run. An invalid or blocked draft is quarantined with its reason and tried again (at most three times per input).
- **Effect**: new concepts wait longer for a draft; published content is unaffected.
- **Do**: a refused key: replace it ([rotate-keys.md](rotate-keys.md#gemini-api-key-gemini_api_key)). An unknown or overloaded model: set the `GEMINI_CONTENT_MODEL` repository variable. A reference that keeps failing shows its reason in the Studio; replace the page. Then rerun.

## Daily batch on Vercel (`build-batch` schedule, every 30 minutes)

The main trigger since LF-76. Vercel Schedules runs the private function `_vercel/build-batch` (bundled from `apps/jobs/src/vercel`) every 30 minutes in production, with up to 15 minutes of jitter on the Hobby plan. It does what `batch.yml` does, without the migrations: those run on every push to `main` (`migrate.yml`). It uses the project's `DATABASE_URL`, the pooled one. GitHub's hourly cron stays on as a backup; the two may overlap safely.

- **Check it runs**: Vercel > the project > Observability > Schedules > `build-batch` shows the next run and the execution history (failed runs answer `500`). Or `vercel schedules executions list build-batch --since 3d`. In the function logs, each run writes `batch.schedule_run_started` and `batch.schedule_run_finished` with the execution id, plus the usual `batch.run_finished` counts.
- **Fails when** a user's batch could not be built, the database is unreachable, or `DATABASE_URL` is missing on Vercel (`ConfigError` at start). Vercel does not retry; the next run 30 minutes later builds whatever is still due. Vercel sends no alert for a failed run, so the GitHub backup run turning red is the one emailed signal.
- **Run it now**: Vercel > Observability > Schedules > `build-batch` > **Run Schedule**, or `vercel schedules invoke build-batch`. Either is safe to repeat.
- **Pause it**: `vercel schedules disable build-batch` (and `enable` to resume). Never rename the schedule: that deletes its history.

## Daily batch on GitHub (`batch.yml`, every hour at :07, backup)

Builds each user's batch from two and a half hours before their refresh time, so it is ready at least an hour before even when GitHub starts the hourly run late.

- **Fails when** one user's batch could not be built (`batch.user_failed`, for example an unknown time zone), migrations fail, or the database is unreachable. Other users are still built.
- **Effect**: Today says the batch is not built yet. The next run of either trigger tries again, until the local day ends.
- **Do**: read `batch.user_failed` for the reason; fix the data or the code, then rerun. A rerun never builds a second batch for a day.

## Migrate (`migrate.yml`, on every push to `main`, or by hand)

Applies pending migrations (or, by hand, undoes the latest one).

- **Fails when** a migration fails. Kysely runs each migration in a transaction, so a failed one leaves the schema as it was. A by-hand `down` without the confirmation text fails on purpose.
- **Effect**: production runs new code on the old schema. Since migrations are backward compatible that is safe for old features; the new feature that needs the migration fails until it is applied.
- **Do**: read the error, fix the migration in a new pull request (never edit one that has run, AGENTS.md §9), merge. If the deployment itself misbehaves meanwhile, roll it back ([deploy.md](deploy.md#roll-back)).
