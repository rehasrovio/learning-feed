# Runbooks

Manual operational tasks for the one production environment (AGENTS.md §14, §19).

| Runbook                                          | When                                                               |
| ------------------------------------------------ | ------------------------------------------------------------------ |
| [deploy.md](deploy.md)                           | How changes go live, previews, checking a deployment, rolling back |
| [restore-database.md](restore-database.md)       | Data was damaged or deleted: restore Neon to an earlier moment     |
| [rotate-keys.md](rotate-keys.md)                 | A secret may have leaked, or the yearly rotation                   |
| [scheduled-workflows.md](scheduled-workflows.md) | An ingest, enrich, batch or migrate run is red                     |
