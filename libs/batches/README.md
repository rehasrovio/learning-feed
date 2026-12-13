# @learning-feed/batches

Builds a user's daily batch ([decision 0007](../../docs/decisions/0007-batch-build-library.md)). The hourly job (`build-batch` in [apps/jobs](../../apps/jobs/README.md#daily-batch)) runs it for every user on their schedule; the API runs it once for a new user's first batch (LF-63).

| File                  | What                                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `batch-schedule.ts`   | Pure: which local day a user's batch is due for, from their refresh time and time zone                            |
| `batch-store.ts`      | Database access: users (blocked ones left out), followed subjects, candidates, saving a batch in one transaction  |
| `compose-batch.ts`    | Pure: the picks, and Unread past `UNREAD_BACKLOG_LIMIT` (LF-72), become cards at positions 1, 2, 3 … with reasons |
| `build-user-batch.ts` | `buildUserBatch(db, logger, { user, batchDate, now })`: one user's batch for one day, if missing. Idempotent      |

`buildUserBatch` returns `built`, `alreadyBuilt`, `withoutSubjects` or `withoutCandidates`. Nothing is stored when there is nothing to show, so a later build can use content published meanwhile. The database allows one batch per user per day, which decides a race between the job and the API.

Tests run on PGlite (`npm test` in this folder, or `npx nx test @learning-feed/batches`).
