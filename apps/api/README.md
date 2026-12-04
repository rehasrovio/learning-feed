# API

HTTP API for Learning Feed, built with [Hono](https://hono.dev). Deployed as Vercel functions from LF-9.

## Run and test

```sh
npx nx test @learning-feed/api
npx nx build @learning-feed/api
```

`createAppFromEnvironment()` builds the app from environment variables and throws `ConfigError` when any is missing or invalid, so the API refuses to start half-configured. Variables are listed, with placeholders, in the repository's `.env.example`.

## Routes

| Route         | Access | What                                                                                                     |
| ------------- | ------ | -------------------------------------------------------------------------------------------------------- |
| `GET /health` | public | Liveness check; never touches the database.                                                              |
| `/auth/*`     | public | Auth.js: `/auth/signin/google`, `/auth/callback/google`, `/auth/session`, `/auth/signout`, `/auth/csrf`. |
| `GET /me`     | signed | The email of the current session.                                                                        |
| anything else | signed | 404 for the allowed user; 401 otherwise, so paths are not revealed.                                      |

## Sign-in and authorisation

- One user. Google is the only provider, through Auth.js (`@auth/core`). Sign-in is refused unless Google reports the account's email as verified and it equals `ALLOWED_EMAIL` (case-insensitive).
- The session is a stateless JWT, encrypted with `AUTH_SECRET`, in the cookie `__Secure-authjs.session-token`: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, 90 days. Reading `/auth/session` re-issues it with a fresh expiry. There are no session tables.
- Every route below the public ones goes through `requireSession`: no valid, unexpired session gives `401 unauthenticated`; a valid session for another email (say, after `ALLOWED_EMAIL` changed) gives `403 forbidden`. Handlers read the caller from `context.var.identity`, and data access must scope every query by it (by `user_id` once LF-3 adds the users table).
- Errors have one shape: `{ "error": { "type", "message", "requestId" } }`, with `requestId` equal to the `X-Request-Id` response header. The schema is in `libs/shared`.
- Refused sign-ins and requests are logged as JSON on standard output with the email masked (`o***@example.com`). Sign-in logs carry the `requestId` of the request that caused them, matching the `X-Request-Id` response header (set on `/auth/*` responses too).

Rotating `AUTH_SECRET` signs everyone out, which for one user is the way to revoke a session.
