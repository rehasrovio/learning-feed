# 0007. The batch build is a library the API shares with the job

- Status: accepted
- Date: 2026-12-13
- Ticket: LF-63

## Context

Since LF-61 anyone can sign in. A new user's first batch was built only by the hourly `build-batch` job, so right after onboarding Today could say "not ready" for up to an hour. That is the moment a newcomer decides whether the app is worth it.

The build code (schedule, loading candidates, composing, saving) lived in `apps/jobs/src/batches`. Apps may not import each other, and `scope:api` could use only `scope:db` and `scope:shared`, so the API could not build a batch.

## Decision

Move the build into **`libs/batches`** (`type:lib`, `scope:batches`), which depends on `scope:db`, `scope:ranking` and `scope:shared`. Both `apps/jobs` and `apps/api` use it.

- The job keeps the schedule: every hour, each user's batch is built in the hour before their refresh time (`batchDateToBuild`).
- The API builds a batch in one case only: `GET /v1/today` finds no batch for the user's today and the user has never had a batch. That is a new user just after onboarding.
- Both call the same `buildUserBatch`. The one-batch-per-user-per-day rule in the database decides any race between them.

## Consequences

- A new user reads straight after onboarding.
- The API does more work on one request in a user's life: a bounded query (at most 500 candidates) and one transaction.
- `GET /v1/today` can now write, once per user. It stays idempotent: a repeat finds the batch and reads it.
- The jobs and the API ship the same build code, so a change to it reaches both in one deploy.

## Alternatives considered

- **Building from `PUT /v1/subjects`.** Onboarding saves the subjects and the batch size at the same time, so the batch could be built at the wrong size.
- **Triggering the GitHub workflow from the API.** That needs a GitHub token in the API, takes a minute or more, and the hourly concurrency group could queue it behind a running build.
- **Running the job every 5 minutes.** That costs GitHub Actions minutes all day for an event that happens once per user.
