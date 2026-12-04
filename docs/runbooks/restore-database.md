# Runbook: restore the database

The only database is the Neon project's default branch ([decision 0001](../decisions/0001-one-environment.md)). Neon keeps a history of every change, and on the **Free plan the restore window is 6 hours (up to 1 GB of changes)**; there are no scheduled backups, and 1 manual snapshot is allowed ([Neon plans](https://neon.com/docs/introduction/plans)). Anything older than 6 hours cannot be restored from history.

## When to restore

- A migration or job damaged or deleted data, and undoing the migration would not bring it back.
- Data was deleted by mistake.

Act quickly: the window moves on every minute.

## 1. Stop writes

So nothing new is written on top of the damage, and nothing written after the restore point is lost unnoticed:

1. GitHub > Actions: open **Ingest**, **Enrich**, **Daily batch** and **Migrate**, and for each choose **...** > **Disable workflow**.
2. Do not use the app until the restore is done (its actions wait on the device and are sent later).

## 2. Find the restore point

Pick a time (UTC) just before the damage: the failing run's start in GitHub Actions, or the time of the mistaken change.

To check it first without changing anything, in the Neon console: **Backup & Restore** > **Time Travel Assist**, choose the time, and run read-only queries, for example `select count(*) from items;`.

## 3. Restore

Neon console ([instant restore](https://neon.com/docs/guides/branch-restore)):

1. Open the project, then **Backup & Restore** > **Restore from history**.
2. **Branch to restore**: the default branch (`main` or `production`).
3. **From history**: enter the timestamp from step 2.
4. **Next**, review, **Restore**.

Or with the Neon CLI (`npm i -g neonctl`, then `neonctl auth`):

```sh
neonctl branches restore <branch> ^self@<timestamp, e.g. 2026-12-04T09:15:00Z> --preserve-under-name <branch>_before_restore
```

What happens: the branch's data and schema are replaced as they were at that moment. The state before the restore is kept on a new branch (`<branch>_old_<time>`, or the name given). The connection string does not change, so nothing needs updating in Vercel or GitHub; open connections drop once and reconnect.

## 4. Check and resume

1. Signed in to the app in the browser, `https://<production domain>/api/ready` answers `ready`.
2. Open the app; Today loads and sources are there.
3. If the restore point is before the latest migration, run GitHub > Actions > **Migrate** > direction `up` (only if the migration itself was not the problem).
4. Re-enable the workflows disabled in step 1.
5. Once sure, delete the backup branch in the Neon console (Branches): the Free plan allows 10 branches per project.

## Copying something back instead

To recover a few rows rather than everything, create a branch from the past instead of restoring: Neon console > **Branches** > **New branch**, parent the default branch, **Past data** at the timestamp. Read the rows from that branch's connection string, write them back with care, then delete the branch.

## Before a risky change

Take the one manual snapshot the Free plan allows (Neon console > **Backup & Restore** > snapshot), or create a branch from the current state. Either survives past the 6-hour window until deleted.
