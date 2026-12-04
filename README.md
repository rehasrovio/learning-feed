# Learning Feed

A short, finite daily feed of things worth knowing, built to replace the reflex to open LinkedIn. Sources are ones you chose; each day's batch has a real end; what you save comes back later so you keep it.

Status: **experiment**, being built towards an MVP. Product and UX spec, screen designs and the ticket plan live outside this repository.

## Requirements

- Node.js 24 LTS (`.nvmrc`; 22 or later works). With nvm: `nvm use`.
- npm 10 or later.
- Docker, only for the local database (`npm run db:up`) and, from LF-3, integration tests.

## Setup

```sh
npm ci                 # installs dependencies and the pre-commit hook
cp .env.example .env.local
npm run check          # lint, typecheck, test and build every project
```

## Commands

| Task                                       | Command                                                             |
| ------------------------------------------ | ------------------------------------------------------------------- |
| Run the web app locally                    | `npx nx dev @learning-feed/web`                                     |
| Lint / typecheck / test / build everything | `npm run lint` · `npm run typecheck` · `npm test` · `npm run build` |
| End-to-end journeys (Playwright)           | `npm run e2e` (first time: `npx playwright install chromium`)       |
| Only what a branch changed                 | `npm run affected`                                                  |
| Format / check formatting                  | `npm run format` · `npm run format:check`                           |
| Scan for secrets                           | `npm run secrets:check`                                             |
| Start / stop local Postgres                | `npm run db:up` · `npm run db:down`                                 |

Nx caches results, so a second run of an unchanged project is instant.

## Layout

| Path           | What                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------- |
| `apps/web`     | Installable web app (Vite + React PWA) ([screens, offline, data layer](apps/web/README.md)) |
| `apps/api`     | HTTP API (Hono), deployed as Vercel functions ([sign-in and routes](apps/api/README.md))    |
| `libs/shared`  | zod schemas and types shared by the apps ([contracts](libs/shared/README.md))               |
| `libs/ranking` | scoring and the daily batch pick, pure functions ([ranking](libs/ranking/README.md))        |

Apps may depend on libraries, never on each other; `libs/shared` depends on nothing in the repo, and `libs/ranking` only on `libs/shared`. ESLint enforces this (`@nx/enforce-module-boundaries`). Conventions for every change are in [AGENTS.md](AGENTS.md).

## Checks

- **Pre-commit** (husky + lint-staged): Prettier, ESLint on staged TypeScript, secretlint on staged files.
- **CI** (`.github/workflows/ci.yml`, every PR and push to `main`): format check; lint, typecheck, test and build for affected projects; Playwright end-to-end journeys (with axe accessibility checks) for affected projects; `npm audit` at high severity; gitleaks secret scan over the full history.

This repository is public. Secrets live only in `.env.local` (git-ignored) and in the hosting providers' settings.

## Deferred while this is an experiment

Recorded here so moving to production is a checklist, not a rewrite (AGENTS.md §2):

- Deployment, environments and scheduled jobs (LF-9).
- Database migrations and integration tests against Postgres (LF-3).
- Structured logging, metrics, tracing and alerts.
- Performance budgets for page load and API latency.
- Container image build and image scanning (the app deploys to Vercel, not containers).
- Migration upgrade/downgrade checks and API compatibility checks in CI (once there is a schema and a public API).
- Coverage thresholds.
- Rate limits on the public `/auth/*` routes (only one account can ever sign in; Auth.js' CSRF, state and PKCE checks already apply).
- CORS: none configured, because the web app and API are planned on one origin (LF-9). An explicit allow-list is needed if that changes.
- Resolving the session email to a `user_id` (LF-3 adds the users table); until then handlers get the email as the identity.
- The web app reads only the LF-10 fixtures: the API-backed data source (LF-5 `GET /today`, LF-11 topics), sending queued actions to `POST /interactions`, refreshing the session through `/auth/session`, and saving onboarding choices and the Done reflection on the server all arrive with the API wiring. Until then those stay on the device.
- Web performance budget and code splitting by route (the bundle is about 115 kB gzipped).
