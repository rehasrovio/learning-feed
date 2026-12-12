# @learning-feed/web

The installable web app (PWA): Onboarding on first run, then Today (one card at a time, a real end) and Done, and Sources (add, weight and mute). Library is a tab whose screen arrives later; it says so plainly.

It talks to the API (`apps/api`) when built with `VITE_API_BASE_URL`, and otherwise runs on the LF-10 fixtures from `@learning-feed/shared/fixtures` with nothing sent anywhere (tests, the Playwright journeys in CI, and local work on the screens).

## Configuration

| Variable            | What                                                                                                                                                                                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_API_BASE_URL` | Where the API is: an `https://` address, or a path such as `/api` when the API is served from the app's own origin. Unset or empty: the fixtures. An address that is set but not usable stops the app at start (`WebConfigError`) instead of quietly showing fixtures. Read at build time. |

Vite reads it from the environment or from `apps/web/.env.local` (never committed). Leave it unset when running the tests or the Playwright journeys: they run on the fixtures. The session cookie is `SameSite=Lax` and the API sends no CORS headers, so in production the API is served from the app's own origin, under `/api`. On Vercel the variable is not set by hand: `npm run vercel-build` builds production with `/api` and previews on the fixtures ([deploy runbook](../../docs/runbooks/deploy.md)). The service worker never answers a navigation to an API path (`src/app/api-paths.ts`: `/api`, `/auth/`, `/v1/`, `/health`, `/ready`, `/me`) with the app shell, so sign-in always reaches the server.

## Run it

From the repository root:

```sh
npx nx dev @learning-feed/web        # dev server with hot reload
npx nx build @learning-feed/web      # production build in apps/web/dist (service worker included)
npx nx test @learning-feed/web       # Vitest + Testing Library
npx nx e2e @learning-feed/web        # builds, then Playwright against `vite preview`
```

Playwright needs its browser once per machine: `npx playwright install chromium`.

## How it is put together

| Path                      | What                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `src/app`                 | The shell (tabs, onboarding gate), service wiring and providers                                                  |
| `src/data`                | `FeedSource` (the data-layer interface), its fixture and HTTP implementations, the session, TanStack Query hooks |
| `src/features/today`      | The Today screen: card, progress, gestures and keys, progress kept on the device                                 |
| `src/features/done`       | Done: counts, the optional reflection, two exits                                                                 |
| `src/features/onboarding` | Topics, starter sources, batch size, add to home screen; stores the picks on the server                          |
| `src/features/sources`    | Sources: the list (type, weight, mute, numbers, last fetch), add by URL with a topic picker, "Show more" pages   |
| `src/features/actions`    | The outbox: save/skip/open/more-like-this queued on the device, and its sync to the server                       |
| `src/features/session`    | Renewing the session on open, and the signed-out screen                                                          |
| `src/platform`            | Device storage, clock, formatting, the install prompt                                                            |
| `src/styles`              | Colour tokens (light and dark) and the shared primitives                                                         |

- **Data layer.** Screens read server state only through the hooks in `src/data/queries.ts`, which call a `FeedSource`. `main.tsx` picks the implementation from `VITE_API_BASE_URL`: `createHttpFeedSource` (`src/data/http`) or `createFixtureFeedSource`. The HTTP one calls `GET /v1/today`, `GET`/`POST /v1/topics`, `GET`/`POST`/`PATCH /v1/sources`, `GET`/`PUT /v1/subjects` and `POST /v1/interactions` with the session cookie (`credentials: 'include'`), a 15-second timeout per request, and validates every answer with the shared zod schema. Every implementation fails only with the errors in `src/data/request-errors.ts`: `RejectedRequestError` (the server refused the request; its message, type and field errors), `UnauthenticatedError` (401, or 403 for an account no longer allowed), `NetworkError` (offline, unreachable, timed out) and `UnexpectedResponseError` (5xx, not JSON, or an answer that breaks the contract; with the `X-Request-Id`).
- **Session.** On every open the app calls `GET /auth/session`, which makes Auth.js re-issue the 90-day cookie, so the session slides as long as the app is used. The app does not wait for it: it opens on Today from the device at once. If that call, a data request or sending actions finds the session gone, a signed-out screen replaces the app with a "Sign in with Google" link to `/auth/signin`, returning to the app afterwards; queued actions stay on the device. Offline, the renewal fails quietly. The fixture build is always signed in.
- **Offline.** The service worker (vite-plugin-pwa, Workbox) precaches the app shell. Today's batch is also cached on the device (`localStorage`, one day only) and shown at once on the next open while a fresh copy is fetched in the background (the device copy always counts as stale, so every open asks the source); if the source cannot be reached the cached batch is used. Progress through the batch and every action are stored on the device first.
- **Actions.** Each action is queued in the outbox with a client-generated id, which doubles as the idempotency key for `POST /v1/interactions` (the server answers `duplicate` for an id it already has). The outbox is sent when the app opens, right after each new action, and when the device comes back online (`online` event), in requests of 50 (inside the contract's 100 and the API's 16 KiB body limit), one send at a time. Offline, a missing route, rate limiting or a server error leave the actions queued for the next trigger. Actions the server refuses as invalid or too large are moved, with the reason, to `lf.outbox.rejected.v1` (only those its field errors name, when it names any) so one bad action cannot block the queue.
- **Sources.** Lists the user's sources a page at a time (20, with "Show more sources"), each with its type, host, items in the last 30 days, saves ("Not tracked yet" until the server counts them), when it was last fetched and the last fetch error. Weight (1–5) and mute are sent as soon as they change; the control shows the requested value while saving and the stored value again if saving fails, with the reason on the row. Adding checks the address with the shared URL schema, then shows the server's reason (no feed, not a channel, already followed) under the field. An optional topic picker (the user's topics from `GET /v1/topics`, at most 10) files the new source under the ticked topics; if the topics do not load, the source can still be added. On the fixtures, sources and topics live in memory and an added URL is named after its host; feed detection is the server's job (`POST /v1/sources`).
- **Subjects** (LF-45). The Sources screen starts with "Subjects you follow", one checkbox per subject in the catalogue (`SUBJECTS` in `libs/shared`), saved with `PUT /v1/subjects`. The daily build draws Learning Feed's published cards and lessons from them. A library card on Today shows its subject, its type and its read time, and has no Open link until the in-app reader (LF-46). Today with neither subjects nor sources says "Nothing to build from yet" and points here.
- **Studio** (editors only, LF-42). The tab appears when `GET /v1/me` says the caller is an editor; the server checks the role on every Studio request regardless. The screen is its own chunk (`React.lazy`) and is left out of the service worker precache, so readers never download it. It has:
  - the queue (filters by state and subject, a page at a time) and an "Add a concept" form;
  - a review view: the draft editor (fields checked with the shared schema, server field errors next to the same fields), the automated check results, the sources with each claim's quote highlighted (`highlight-quotes.ts`), and the history;
  - actions that each take a second step: approve and archive confirm (focus moves to the confirming button), reject asks for a reason, and "Send back for a rewrite" asks for a note.

  Saving sends the draft's ETag; an edit made elsewhere is never overwritten, and the editor is offered a reload. On the fixtures the caller is an editor, and adding a concept writes a fixture draft at once (`fixture-studio-source.ts`), checked with the real `checkDraft`.

- **Onboarding.** Offers the user's existing topics and a short list of suggestions (`src/data/onboarding-catalogue.ts`), and a few well-known starter sources. "Start reading" creates the picked suggestions through `POST /v1/topics` and adds the approved starters through `POST /v1/sources`; it is safe to retry (a topic name the user already has is looked up, a source already followed counts as added), and a failure is shown above the button with the starter it was about. The batch size stays on the device until the server has a setting for it.
- **Layout.** The screen scrolls inside the shell, above the tab bar, so the bar never covers content.
- **Input.** Swipe up next, down previous, right save, left skip, tap open. Keys: `j`/`↓` next, `k`/`↑` previous, `s`/`→` save, `x`/`←` skip, `Enter`/`o` open. Previous and Next buttons sit on the card for screen-reader users.
- **No pull-to-refresh, no "load more".** `overscroll-behavior: none` on the page; the last card turns the progress into Finish, and moving past it shows Done.
- **Accessibility.** Contrast of every colour token pair is checked in both schemes by `src/styles/theme.test.ts`; the Playwright journey runs axe on Onboarding, Today and Done, in light and dark.

## Stored on the device

| Key                     | What                                                                             |
| ----------------------- | -------------------------------------------------------------------------------- |
| `lf.onboarding.v1`      | First-run choices (topic ids, batch size); its presence means onboarding is done |
| `lf.today-cache.v1`     | Today's batch, for instant and offline opening                                   |
| `lf.today-progress.v1`  | Current card and decisions for today's batch                                     |
| `lf.outbox.v1`          | Actions not yet sent (at most 1000, oldest dropped first)                        |
| `lf.outbox.rejected.v1` | Actions the server refused as invalid, with the reason (at most 1000)            |
| `lf.reflection.v1`      | The Done screen's reflection for today's batch                                   |

Every value is validated with zod when read; an invalid one is moved to `<key>.invalid` with a warning instead of being dropped.
