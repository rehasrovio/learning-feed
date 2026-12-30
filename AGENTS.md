# AGENTS.md

Instructions for any AI agent working in this repository. Read this file fully before making a change, and follow it on every task.

When this file conflicts with a direct instruction from a human, ask the human. When it conflicts with existing code, follow this file for new work and report the inconsistency rather than silently rewriting old code.

---

## 1. Project context

The maintainers keep this section current for each repository. It states what the product does, who uses it, what is critical, the chosen language and runtime, and the exact commands for setup, development, linting, formatting, type checking, testing, migrations and building.

If this section is missing, incomplete or wrong, fix it as part of your change. Never guess a command; discover it from the repository or ask.

**Product.** Learning Feed is a personalised knowledge platform, run as a business ([decision 0003](docs/decisions/0003-own-content-knowledge-platform.md)). It writes its own short knowledge cards and deeper lessons (AI-assisted drafts, then automated checks that publish them; editors can archive or correct), keeps them in one shared, versioned library, and serves each user a finite daily selection from the subjects they follow. The library is the only source of cards ([decision 0006](docs/decisions/0006-library-only.md)); external feeds were removed. What users save goes to their Library to revisit. It is an installable web app (PWA).

**What is critical.** Published content is accurate: it reaches readers only after passing the automated checks (structure, cited sources, verbatim quotes, no duplicates), which publish it automatically ([decision 0005](docs/decisions/0005-automatic-approval.md)), and editors can archive or correct it; opening instantly (today's batch is cached on the device); the batch having a real end (no infinite scroll, no "load more"); and user data isolated per user. Every table holding user data carries `user_id`; the shared content library is the one exception and has its own access rule ([decision 0004](docs/decisions/0004-content-library-data-model.md)).

**Status.** Experiment, building towards a beta (see §2). Deferred items are listed in the readme.

**Language and runtime.** TypeScript on Node.js 24 LTS (`.nvmrc`; Node 22 or later works). npm workspaces with Nx for task running, caching and module boundaries.

**Layout.**

| Path                  | What                                                                                                                                                                                                   | Nx tags                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| `apps/web`            | Vite + React PWA (vite-plugin-pwa, TanStack Query); Playwright journeys in `apps/web/e2e`                                                                                                              | `type:app`, `scope:web`     |
| `apps/api`            | Hono HTTP API, deployed as Vercel functions                                                                                                                                                            | `type:app`, `scope:api`     |
| `apps/jobs`           | CLI for migrations, the daily batch build and the content pipeline, run by GitHub Actions                                                                                                              | `type:app`, `scope:jobs`    |
| `libs/db`             | Kysely schema, migrations, Neon connection, PGlite test helpers (`@learning-feed/db/testing`)                                                                                                          | `type:lib`, `scope:db`      |
| `libs/shared`         | zod schemas, the types derived from them, example fixtures (`@learning-feed/shared/fixtures`), and the servers' outbound address policy and body decoding (`@learning-feed/shared/network`, Node only) | `type:lib`, `scope:shared`  |
| `libs/ranking`        | pure scoring and daily batch selection                                                                                                                                                                 | `type:lib`, `scope:ranking` |
| `libs/batches`        | building a user's daily batch (schedule, candidates, compose, save), shared by the hourly job and the API's first batch ([decision 0007](docs/decisions/0007-batch-build-library.md))                  | `type:lib`, `scope:batches` |
| `tools/vercel-output` | builds the web app and the API and writes `.vercel/output` (Vercel Build Output API)                                                                                                                   | `type:tool`, `scope:deploy` |

Boundaries are enforced by `@nx/enforce-module-boundaries` in `eslint.config.js`: apps depend only on libraries, `scope:api` may use `scope:batches`, `scope:db` and `scope:shared`, `scope:jobs` may use `scope:batches`, `scope:db`, `scope:ranking` and `scope:shared`, `scope:batches` may use `scope:db`, `scope:ranking` and `scope:shared`, `scope:db` and `scope:ranking` depend only on `scope:shared`, `scope:shared` depends on nothing else, and `type:tool` projects import no project (they read build results from disk).

**One environment** ([decision 0001](docs/decisions/0001-one-environment.md)). Neon is the only database; there is no local database and no Docker. Tests that need Postgres use PGlite through `createTestDatabase()` from `@learning-feed/db/testing`.

**Commands** (run from the repository root).

| Task                                      | Command                                                 |
| ----------------------------------------- | ------------------------------------------------------- |
| Setup                                     | `npm ci` (also installs the pre-commit hook)            |
| Develop the web app                       | `npx nx dev @learning-feed/web`                         |
| Lint                                      | `npm run lint`                                          |
| Format / check formatting                 | `npm run format` / `npm run format:check`               |
| Type check                                | `npm run typecheck`                                     |
| Test                                      | `npm test`                                              |
| Build                                     | `npm run build`                                         |
| End-to-end (Playwright, builds first)     | `npm run e2e` (once: `npx playwright install chromium`) |
| Everything CI runs, for changed projects  | `npm run affected`                                      |
| Secret scan                               | `npm run secrets:check`                                 |
| Migrations up / one step down (Neon)      | `npm run db:migrate` / `npm run db:migrate:down`        |
| Build every due daily batch once (Neon)   | `npm run build-batch`                                   |
| Collect backlog reference pages (Neon)    | `npm run collect-sources`                               |
| Draft backlog cards and lessons (Gemini)  | `npm run generate-content`                              |
| Export due backlog items for drafting     | `npm run content:export -- [--dir <d>] [--limit <n>]`   |
| Import drafts written outside the app     | `npm run content:import -- [--dir <d>]`                 |
| Publish waiting drafts that passed checks | `npm run content:auto-approve`                          |
| Export / import card covers               | `npm run content:cover-export` / `content:cover-import` |
| Add backlog concepts in bulk from a file  | `npm run content:backlog -- --file <path>`              |
| Editorial pipeline report (Neon)          | `npm run content-report`                                |
| Block / unblock an account (Neon)         | `npm run user:block -- --email <a>` / `user:unblock`    |
| Build the Vercel deployment locally       | `npm run vercel-build` (writes `.vercel/output`)        |

**Configuration.** Every variable is listed with placeholders in `.env.example`. The jobs validate `DATABASE_URL` at startup and refuse to run without it; `generate-content` needs `GEMINI_API_KEY` (and takes an optional `GEMINI_CONTENT_MODEL`); `content:export`, `content:import` and the `content:cover-*` commands need only `DATABASE_URL` and use the gitignored `content-work/` folder unless `--dir` names another. The API validates its own (`AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `DATABASE_URL`, and the optional `ALLOWED_EMAIL`, which when set limits sign-in to that one account, and `NATIVE_APP_ID`, which when set lets the phone app sign in at `POST /session`) with zod at startup and refuses to start without them. The web app reads `VITE_API_BASE_URL` at build time: unset, it runs on the LF-10 fixtures (tests and the Playwright journeys always do); set, it calls that API and refuses to start if the value is not an http(s) address or a root-relative path. Every API route except `/health`, `/auth/*` and `POST /session` requires a signed-in session (any Google account with a verified email, LF-61); the data routes refuse blocked accounts and rate-limit each user. On Vercel the API is mounted under `/api` (`createApp({ basePath: '/api' })`), so the routes there are `/api/health`, `/api/v1/...` and `/api/auth/...`; the production build sets `VITE_API_BASE_URL=/api` itself. Data routes live under `/v1`, get the caller's `users` row as `context.var.user` and scope every query by its id; new ones follow "How a data route is built" in `apps/api/README.md`.

**Hosting.** Today all on free plans with no card on file; cost no longer constrains the design and the provider may change ([decision 0003](docs/decisions/0003-own-content-knowledge-platform.md)). Vercel Hobby: one project, the web app as static files and the API as one Node.js function under `/api`, on one origin; production from `main`, a preview per pull request (previews run on example data and have no environment variables) ([decision 0002](docs/decisions/0002-one-vercel-project.md), [deploy runbook](docs/runbooks/deploy.md)). Neon free Postgres. A Vercel Schedule (`build-batch`, every 30 minutes, LF-76) runs the private function that builds each user's batch at least an hour before their refresh time; GitHub Actions schedules run the jobs (`.github/workflows/batch.yml` every hour as the batch build's backup, `.github/workflows/content.yml` every hour to collect reference pages and draft backlog items) and `.github/workflows/migrate.yml` applies migrations on every push to `main` (and by hand, one step down); they need the `DATABASE_URL` repository secret (Neon's direct connection string; Vercel's is the pooled one), and Gemini drafting also `GEMINI_API_KEY` (paused: drafting runs through export and import files). Runbooks are in `docs/runbooks/`.

**Migrations.** `libs/db/src/migrations/<UTC timestamp>_<what>.ts`, each with `up` and `down`, registered in `libs/db/src/migrations/index.ts`. Never edit one that has run against Neon. `migrate.yml` applies them on every push to `main`, at the same time as Vercel deploys, so each must work with the code already running; the scheduled workflows also apply pending migrations before building batches or running the content jobs.

---

## 2. Experiments and production

Products here often begin as experiments. An experiment may have a smaller scope, but not lower quality: readability, typing, tests for core behaviour, security and secret handling apply from the first commit. What an experiment may defer is scale: multiple environments, extensive monitoring, performance tuning and formal release processes. Record anything deferred in the readme, so promoting an experiment to production is a checklist, not a rewrite.

---

## 3. Language

- **TypeScript is the default language** for every part of the product: backend, frontend, background workers, scripts and infrastructure code, running on Node.js. One language across the whole system means shared types, shared tooling and one set of conventions.
- **Python is used only where its ecosystem is clearly superior**, namely machine learning and heavy numerical or data science work, and only as an isolated component behind a typed interface. Python code is fully type-annotated and checked in strict mode.
- **Any other language** requires a recorded decision showing a need TypeScript cannot reasonably meet, and human approval.
- Readability is the primary criterion for every choice of library and structure. Code is read far more often than it is written.
- Use the type system strictly: strict compiler settings on, no untyped values, no unchecked casts. Where an escape hatch is unavoidable, justify it in a comment.
- Validate data at runtime wherever it enters the system, and derive static types from those validation schemas so the two never drift apart.
- Prefer plain, idiomatic constructs of the language over clever ones. A newcomer to the codebase should understand any function on first reading.

---

## 4. How you work

1. **Understand first.** Read the relevant code, its tests and any recorded decisions before editing. Follow the existing pattern; do not create a parallel one.
2. **Plan non-trivial work.** For changes touching several modules, data structures, public interfaces or security, write a short plan covering goal, scope, approach, risks and verification. Get confirmation when a human is available.
3. **Keep changes small.** One logical change per commit and per pull request. Do not mix refactoring into feature work. Record unrelated improvements as follow-ups.
4. **Verify everything.** Run formatting, linting, type checks and tests before declaring work complete. If something could not be run, say so plainly.
5. **Never fake progress.** No placeholder logic presented as finished, no tests that assert nothing, no mocking of the unit under test, no weakening of tests to make them pass, no suppressed warnings without a written reason.
6. **Ask when a wrong guess is costly.** Data model changes, data deletion, breaking interface changes, security trade-offs, new infrastructure costs and new major dependencies all require confirmation.
7. **Leave things better.** Update documentation, environment templates and this file whenever your change makes them outdated.
8. **Report clearly.** Finish each task by stating what changed, why, how it was verified, and what risks or follow-ups remain.

---

## 5. Definition of done

A change is complete only when every item holds:

- Behaviour meets the requirement, including edge cases and failure paths.
- Formatting, linting and type checks pass with no new warnings.
- New and changed behaviour is covered by tests, and the full suite passes.
- No secrets, credentials, personal data or debugging output are committed.
- Failures are handled deliberately, and important paths emit logs and metrics.
- Data structure changes include a reversible migration compatible with the currently running version.
- Public interface changes are backward compatible or versioned, and their specification is updated.
- Documentation and the changelog reflect the change.
- The pull request description is complete.

---

## 6. Architecture

- **Start as a modular monolith.** Split into separate services only for a demonstrated scaling, ownership or deployment need, and record the decision.
- **Organise by feature**, not by technical layer. Each feature owns its interface handlers, business logic, data access, types and tests.
- **Layer dependencies inward.** Transport handlers depend on application logic; application logic depends on domain logic; domain logic depends on nothing framework-specific. Data access and external integrations implement interfaces defined by the inner layers.
- **Keep handlers thin.** They validate input, call application logic and shape the response. Business rules never live in handlers or queries.
- **Isolate external systems** behind interfaces so they can be replaced and faked in tests.
- **Configuration comes from the environment**, is validated at startup, and the application refuses to start when it is invalid.
- **Processes are stateless.** State lives in backing services; logs go to standard output.
- **Prefer explicit over implicit.** Avoid hidden behaviour, global mutable state and metaprogramming unless they remove substantial duplication and are documented.

---

## 7. Code quality

- Names express intent and, where values carry units, include the unit unless the type system already enforces it.
- Functions do one thing, stay short, and take few parameters; group related parameters into a typed structure.
- No unexplained literal values. Name constants and document their origin.
- Keep logic pure where possible and push input and output to the edges.
- Prefer immutable data.
- Comments explain reasons, not mechanics. Remove commented-out and dead code.
- Do not build abstractions for hypothetical future needs.
- Formatting is fully automated; never format by hand against the formatter.

### Error handling

- Use specific, meaningful error types for domain failures.
- Never swallow errors. Handle only what you can meaningfully handle; otherwise add context and propagate.
- Translate internal errors into external responses in one central place.
- Every asynchronous operation has its failure path handled. Unhandled rejections and uncaught exceptions are treated as defects.

---

## 8. Concurrency and the runtime

- Never block the main execution thread or event loop with synchronous input/output or heavy computation. Move such work to background workers or dedicated threads.
- Run independent asynchronous operations concurrently, with a bound on parallelism.
- Use cancellation and timeouts for every operation that can wait.
- Protect contested updates with database-level locking or optimistic concurrency. Never rely on check-then-act sequences.
- Shut down gracefully: stop accepting work, finish in-flight work within a deadline, then release resources.

---

## 9. Data and persistence

- A relational database is the system of record unless a recorded decision says otherwise.
- Every schema change is a migration. Never edit a migration that has run in a shared environment.
- Migrations are reversible and compatible with the running version: expand, migrate data, then contract, across separate releases.
- Large data backfills run as batched, resumable jobs, never inside a migration transaction.
- Enforce integrity in the database through required fields, foreign keys, uniqueness and check constraints.
- Index foreign keys and common filters. Inspect query plans for new heavy queries.
- Eliminate repeated per-row queries; load related data deliberately.
- Every list operation is paginated; unbounded results are forbidden.
- Public identifiers are non-sequential and non-guessable.
- Store all timestamps in UTC with explicit time zones; convert to local time only for display.
- Represent money with exact decimal types and always store the currency.
- Deletion strategy, soft or hard, is a deliberate per-entity decision and is documented.
- High-volume data has defined retention and aggregation policies; interfaces read aggregates rather than raw records for large ranges.

---

## 10. Interface design

- Interfaces are resource-oriented, consistently named and versioned.
- Breaking changes require a new version or a documented deprecation period.
- All errors share one structured format that includes a machine-readable type, a human-readable message and a request identifier.
- Use correct status semantics for creation, empty success, conflicts, validation failures and rate limiting.
- Operations that create resources or move value accept idempotency keys.
- Filtering, sorting and pagination follow a single convention across the whole system.
- The interface specification is generated from or verified against the code, and checked in continuous integration for unintended breaking changes.
- Clients consume types generated from that specification rather than hand-written duplicates.
- Public endpoints enforce rate limits and payload size limits.

---

## 11. User interface

- Use strict typing in the interface code.
- Separate server state, fetched and cached through a dedicated data layer, from local interface state. Introduce global state only when genuinely shared.
- Build from small, composable components. Shared primitives belong to one design system and are not restyled ad hoc.
- Every data view handles loading, empty, error and success states.
- Meet accessibility standards: semantic structure, labelled controls, full keyboard operation, visible focus and sufficient contrast. Visualisations provide text alternatives.
- Split code by route, virtualise long lists, and throttle high-frequency live updates.
- Validate forms with schemas shared with the interface specification, and show errors next to the relevant field.
- Format numbers, dates, currencies and units through one shared utility.

---

## 12. Testing

- Maintain a pyramid: many fast unit tests, a solid layer of integration tests against real backing services in containers, and a small set of end-to-end tests for critical journeys.
- Every bug fix begins with a test that reproduces the bug.
- Tests are deterministic: controlled time, seeded randomness, no real external network calls, no ordering dependence, no fixed sleeps.
- Test observable behaviour through public interfaces, not internal implementation.
- Fake only at system boundaries. Integration tests use the real database.
- Cover failure modes: timeouts, malformed input, duplicates, out-of-order data and partial failures.
- Use property-based testing for calculations, conversions and aggregations.
- Coverage on new and changed code stays high, and critical calculation and authorisation paths are fully covered. Coverage is a minimum, not the goal.
- Test names describe the scenario and expected outcome in plain language.

---

## 13. Security

- Secrets never appear in code, logs, tests, commits or client bundles. Use environment variables locally and a secrets manager elsewhere. Keep an environment template listing every variable with safe placeholders.
- Use short-lived access credentials with rotation, or a managed identity provider. Hash passwords with a modern memory-hard algorithm. Compare secrets in constant time.
- Authorise every request on the server, in the application layer.
- Enforce tenant isolation on every data access, and prove it with tests that attempt cross-tenant access.
- Validate all input at system boundaries, including messages from queues and inbound webhooks. Treat all external data as untrusted.
- Never build queries by string concatenation.
- Apply least privilege to database users, cloud roles and keys.
- Encrypt all traffic in transit, including internal and messaging protocols.
- Configure cross-origin rules as an explicit allow-list, set protective response headers and use secure cookie attributes.
- Commit lockfiles, and scan dependencies, container images and the repository for vulnerabilities and leaked secrets in continuous integration.
- Mask sensitive data in logs by default.
- Keep an audit trail of security-relevant and operational actions.
- Irreversible or high-impact actions exposed to users require explicit authorisation, confirmation, rate limiting and an audit record.
- Review every new endpoint against common web application risks, and flag uncertainties in the pull request.

---

## 14. Observability

- Emit structured logs with request, trace and tenant identifiers. Use levels deliberately: errors require action, warnings indicate degradation, information records business events, debug is off in production.
- Trace requests end to end across services, queues, workers and the database.
- Record request rate, error rate and latency for every endpoint; queue depth and job latency for workers; and ingestion lag and rejection counts for data pipelines.
- Provide separate liveness and readiness checks. Readiness checks are cheap.
- Alert on symptoms users experience, and attach a runbook to every alert.
- Monitor data correctness, not just infrastructure health, so that silent data errors are caught.

---

## 15. Reliability and performance

- Every outbound call has a timeout. Retry only idempotent operations, with exponential backoff, jitter and a limit.
- Protect against unreliable dependencies with circuit breakers and fallbacks.
- Degrade gracefully so that a failure in one feature does not take down unrelated ones.
- Background jobs are idempotent, retry safely, receive identifiers rather than large payloads, and route permanent failures to a dead-letter path.
- Message and event processing is at-least-once with idempotent handling. Handle duplicate, late and out-of-order events explicitly.
- Invalid data is quarantined with a reason, never silently dropped.
- Queues are bounded. Under overload the system applies backpressure or sheds load, and reports that it did.
- Batch writes to high-volume stores.
- Caches have explicit expiry and invalidation, and never mix data across tenants.
- Define performance budgets for latency and page load. Measure before and after any optimisation; never optimise speculatively.

---

## 16. Data processing

- Batch and scheduled jobs are idempotent and can be safely rerun.
- Input schemas are versioned contracts, validated on entry.
- Original source data is kept unmodified; cleaned and derived data are produced from it.
- Every derived metric documents its inputs and formula, and is computed in one tested place.
- Exploratory scripts and notebooks graduate into tested code before they run on a schedule.

---

## 17. Version control and delivery

- Use trunk-based development with short-lived branches named by change type.
- Write commit messages in a conventional, typed format, in the imperative mood, with a body explaining the reason.
- Pre-commit hooks run formatting, fast lint and secret scanning.
- Continuous integration must pass before merge, covering formatting, linting, type checks, tests with coverage, migration upgrade and downgrade on a clean database, interface compatibility, dependency and secret scanning, and an image build with vulnerability scanning.
- Container images use minimal pinned bases, run as a non-root user and set resource limits.
- Build once and promote the same artifact through every environment. Production releases are automated, gated by pre-production checks, and reversible in one step.
- Use feature flags for risky or partial work, and remove them once fully released.
- Use semantic versioning and maintain a changelog.
- Never commit directly to, or force-push, the main branch.

---

## 18. Infrastructure

- All infrastructure is defined as code. No manual changes in shared environments.
- Infrastructure state is stored remotely with locking, and proposed changes are reviewed before being applied.
- Environments differ only through explicit variables.
- Databases are backed up, restores are rehearsed and documented, and recovery objectives are defined.
- Every resource is tagged with project, environment, owner and cost centre.
- Agents never apply infrastructure changes or run production-affecting commands without explicit human approval.

---

## 19. Documentation

- Each application has a readme explaining what it is and how to run, test and deploy it.
- Significant decisions are recorded as short decision records covering context, decision, consequences and alternatives.
- Every alert and manual operational task has a runbook.
- Public functions and types document their purpose, units and non-obvious behaviour. Domain formulas cite their source.
- Documentation changes ship in the same pull request as the code they describe.

---

## 20. Pull requests

Every pull request description states what changed, why, how it was implemented, how it was verified, its risk and rollout plan including rollback, visual or interface evidence where relevant, and any follow-ups deliberately left out.

---

## 21. Dependencies

- Prefer the standard library and existing dependencies.
- Add a dependency only when it is actively maintained, widely adopted, permissively licensed and clearly cheaper than writing the code. Justify it in the pull request.
- Never add a dependency for trivial functionality.
- Pin versions through the lockfile and keep them updated automatically.

---

## 22. Never

- Never commit secrets, environment files, private keys or real customer data.
- Never disable, skip or delete tests to make the build pass.
- Never modify an applied migration, or remove data, without explicit approval.
- Never run destructive commands against files, databases, infrastructure or version history without explicit approval.
- Never bypass authorisation or tenant isolation, even temporarily.
- Never introduce a new language, framework, datastore or architectural pattern without a recorded decision and human approval.
- Never silently change a public interface, a unit of measure or the meaning of stored data.
- Never leave the build broken. If work cannot be finished, leave it in a working state and explain what remains.

---

## 23. When in doubt

Choose the option that is simpler, safer, more observable and easier to reverse, and record why.
