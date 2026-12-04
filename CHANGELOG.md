# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Nx workspace on npm workspaces with `apps/web`, `apps/api` and `libs/shared`, strict TypeScript, ESLint with module boundaries, Prettier and Vitest.
- API liveness endpoint `GET /health`, with its response schema shared through `libs/shared`.
- Local Postgres via Docker Compose and an `.env.example` template.
- Pre-commit hook (format, lint, secret scan) and GitHub Actions CI (format, lint, typecheck, test, build, dependency audit, secret scan).
- Shared domain contracts in `libs/shared` (LF-10): zod schemas and derived types for Topic, Source, Item, Enrichment, Batch and BatchCard, and Interaction; request and response bodies for `GET /today`, `GET/POST/PATCH /sources` and `POST /interactions`; the shared pagination convention and error response shape; and named example fixtures under `@learning-feed/shared/fixtures`.
