# API

HTTP API for Learning Feed, built with [Hono](https://hono.dev). Deployed as Vercel functions from LF-9.

## Run and test

```sh
npx nx test @learning-feed/api
npx nx build @learning-feed/api
```

`createAppFromEnvironment()` builds the app from environment variables (`AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `ALLOWED_EMAIL`, `DATABASE_URL`) and throws `ConfigError` when any is missing or invalid, so the API refuses to start half-configured. Variables are listed, with placeholders, in the repository's `.env.example`.

Tests never connect to Neon: `createApp` takes the database as a dependency, and the tests pass a fresh, migrated PGlite (`@learning-feed/db/testing`).

## Routes

| Route         | Access | What                                                                                                     |
| ------------- | ------ | -------------------------------------------------------------------------------------------------------- |
| `GET /health` | public | Liveness check; never touches the database.                                                              |
| `/auth/*`     | public | Auth.js: `/auth/signin/google`, `/auth/callback/google`, `/auth/session`, `/auth/signout`, `/auth/csrf`. |
| `GET /me`     | signed | The email of the current session.                                                                        |
| `/v1/*`       | signed | Versioned data routes, below. Each acts only on the signed-in user's own rows.                           |
| anything else | signed | 404 for the allowed user; 401 otherwise, so paths are not revealed.                                      |

### Data routes (`/v1`)

Request and response bodies are the schemas in `libs/shared` (`src/topics/topics-api.ts`), validated on the way in.

| Route                  | Body / query                                         | Answers                                                                                                                                            |
| ---------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/topics`       | `?limit=1..100` (default 20), `?cursor=<nextCursor>` | `200 { items: Topic[], nextCursor }`, in name order ignoring case. `nextCursor` is `null` on the last page.                                        |
| `POST /v1/topics`      | `{ name, freshnessHalfLifeHours? }` (default 48)     | `201 Topic`. `409 conflict` (with `fieldErrors.name`) when the user already has that name, ignoring case, so a retried create never doubles.       |
| `PATCH /v1/topics/:id` | `{ name }`                                           | `200 Topic`. `404` when the user has no such topic (another user's topic is a 404 too); `409 conflict` when another of their topics has that name. |

A `Topic` is `{ id, name, freshnessHalfLifeHours, createdAt }`; names are trimmed, 1 to 60 characters, unique per user ignoring case (enforced by the database).

Every `/v1` route also answers:

- `400 validation_failed` for a body, query or path that does not match its schema (malformed JSON, unknown fields, a forged cursor), with `fieldErrors` naming each field;
- `413 payload_too_large` for a body over 16 KiB;
- `401` / `403` as for every signed route.

### How a data route is built (the pattern later routes follow)

- **Feature folder** (`src/topics`): `*-routes.ts` (thin Hono handlers: validate with the shared schema through `http/validation.ts`, call the service with `context.var.user.id`, shape the response), `*-service.ts` (application logic and the store interface it needs), `*-store.ts` (Kysely implementation; every query filters on `user_id`), and an integration test through the whole app on PGlite.
- **Current user**: `requireUser` (`src/users`) resolves the session's email to its `users` row, creating it on the first authorised request (insert-if-absent on the unique email, safe under concurrent first requests), and sets `context.var.user`. `/health`, `/auth/*` and `/me` never touch the database.
- **Errors**: the service throws `NotFoundError`, `ConflictError` or `InvalidInputError` (`src/common/domain-errors.ts`); the central handler in `src/http/errors.ts` is the one place they become the shared error shape. Uniqueness is left to the database and recognised with `isUniqueViolation` from `libs/db`, never checked first.
- **Pagination**: keyset, not offset. The cursor is the opaque base64url JSON of the last row's sort key (`src/common/cursor.ts`), validated against the list's own schema when it comes back; one extra row is read to know whether another page follows.

## Sign-in and authorisation

- One user. Google is the only provider, through Auth.js (`@auth/core`). Sign-in is refused unless Google reports the account's email as verified and it equals `ALLOWED_EMAIL` (case-insensitive).
- The session is a stateless JWT, encrypted with `AUTH_SECRET`, in the cookie `__Secure-authjs.session-token`: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, 90 days. Reading `/auth/session` re-issues it with a fresh expiry. There are no session tables.
- Every route below the public ones goes through `requireSession`: no valid, unexpired session gives `401 unauthenticated`; a valid session for another email (say, after `ALLOWED_EMAIL` changed) gives `403 forbidden`. Handlers read the caller from `context.var.identity`; the data routes also get `context.var.user` (the `users` row) and scope every query by its id. Tests prove a second user's session can neither see nor rename the first user's topics.
- Errors have one shape: `{ "error": { "type", "message", "requestId" } }`, with `requestId` equal to the `X-Request-Id` response header. The schema is in `libs/shared`.
- Refused sign-ins and requests are logged as JSON on standard output with the email masked (`o***@example.com`). Sign-in logs carry the `requestId` of the request that caused them, matching the `X-Request-Id` response header (set on `/auth/*` responses too).

Rotating `AUTH_SECRET` signs everyone out, which for one user is the way to revoke a session.
