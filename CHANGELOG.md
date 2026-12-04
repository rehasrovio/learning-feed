# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Nx workspace on npm workspaces with `apps/web`, `apps/api` and `libs/shared`, strict TypeScript, ESLint with module boundaries, Prettier and Vitest.
- API liveness endpoint `GET /health`, with its response schema shared through `libs/shared`.
- Local Postgres via Docker Compose and an `.env.example` template.
- Pre-commit hook (format, lint, secret scan) and GitHub Actions CI (format, lint, typecheck, test, build, dependency audit, secret scan).
- Single-user Google sign-in for the API through Auth.js (`/auth/*`): only `ALLOWED_EMAIL`, verified by Google, can sign in; the session is a stateless encrypted JWT in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie that lasts 90 days.
- Server-side authorisation on every API route except `/health` and `/auth/*`: 401 without a valid session, 403 for a session of another email. `GET /me` returns the signed-in email.
- One structured error format for the API (`{ error: { type, message, requestId } }`) with its schema in `libs/shared`, and an `X-Request-Id` header on every response.
- API configuration (`AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `ALLOWED_EMAIL`) validated at startup; listed in `.env.example`.
