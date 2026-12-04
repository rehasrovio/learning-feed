# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Nx workspace on npm workspaces with `apps/web`, `apps/api` and `libs/shared`, strict TypeScript, ESLint with module boundaries, Prettier and Vitest.
- API liveness endpoint `GET /health`, with its response schema shared through `libs/shared`.
- Local Postgres via Docker Compose and an `.env.example` template.
- Pre-commit hook (format, lint, secret scan) and GitHub Actions CI (format, lint, typecheck, test, build, dependency audit, secret scan).
