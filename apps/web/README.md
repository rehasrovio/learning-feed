# @learning-feed/web

The installable web app (PWA): Onboarding on first run, then Today (one card at a time, a real end, the batch readable again all day) and Done, and Explore (what the batch is made of, its size and time). Library cards and lessons are read in the app's reader, and what you save waits in the Library to revisit.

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
| `src/features/library`    | The Library (LF-20, LF-68): Unread, Saved and Done, "Show older", queued actions shown at once                   |
| `src/features/reader`     | The reader (LF-46): a card, or a lesson section by section with its questions; links within the library          |
| `src/features/today`      | The Today screen: card, progress, gestures and keys, progress kept on the device                                 |
| `src/features/done`       | Done: counts, today's saves, one item worth revisiting (LF-21), the optional reflection, the exits               |
| `src/features/onboarding` | Subjects and daily pace, add to home screen; stores the picks on the server                                      |
| `src/features/subjects`   | The Explore tab: followed subjects and batch settings (`src/features/settings`)                                  |
| `src/features/actions`    | The outbox: save/skip/open/more-like-this queued on the device, and its sync to the server                       |
| `src/features/session`    | Renewing the session on open, and the signed-out screen                                                          |
| `src/platform`            | Device storage, clock, formatting, the install prompt                                                            |
| `src/styles`              | Colour tokens (light and dark) and the shared primitives                                                         |

- **Data layer.** Screens read server state only through the hooks in `src/data/queries.ts`, which call a `FeedSource`. `main.tsx` picks the implementation from `VITE_API_BASE_URL`: `createHttpFeedSource` (`src/data/http`) or `createFixtureFeedSource`. The HTTP one calls `GET /v1/today`, `GET`/`PUT /v1/subjects`, `GET`/`PATCH /v1/settings` and `POST /v1/interactions` with the session cookie (`credentials: 'include'`), a 15-second timeout per request, and validates every answer with the shared zod schema. A request that cannot reach the server is sent again twice, about 0.5 s and 1.5 s later with jitter (LF-65), but only when repeating it changes nothing more: never a POST, never an edit guarded by `If-Match`, and never after a timeout or any answer. A request that finally fails (unreachable, timed out, or answered outside the contract) is reported to `POST /v1/client-errors` with the device's online and visibility state; reports wait in memory (at most 20) until the device is back online or the page is on screen again, and reporting never throws. Every implementation fails only with the errors in `src/data/request-errors.ts`: `RejectedRequestError` (the server refused the request; its message, type and field errors), `UnauthenticatedError` (401, or 403 for an account no longer allowed), `NetworkError` (offline, unreachable, timed out) and `UnexpectedResponseError` (5xx, not JSON, or an answer that breaks the contract; with the `X-Request-Id`).
- **Session.** On every open the app calls `GET /auth/session`, which makes Auth.js re-issue the 90-day cookie, so the session slides as long as the app is used. The app does not wait for it: it opens on Today from the device at once. If that call, a data request or sending actions finds the session gone, a signed-out screen replaces the app with a "Sign in with Google" link to `/auth/signin`, returning to the app afterwards; queued actions stay on the device. Offline, the renewal fails quietly. The fixture build is always signed in.
- **Offline.** The service worker (vite-plugin-pwa, Workbox) precaches the app shell. Today's batch is also cached on the device (`localStorage`, one day only) and shown at once on the next open while a fresh copy is fetched in the background (the device copy always counts as stale, so every open asks the source); if the source cannot be reached the cached batch is used. Progress through the batch and every action are stored on the device first.
- **Updates** (LF-55). The app registers the service worker itself (`src/platform/register-service-worker.ts`) and looks for a new version each time it comes back to the screen and hourly while open, because an installed app is usually resumed, not launched. A downloaded version waits and is switched to (one reload) only while the app is in the background or before anything was tapped since it appeared (`src/platform/app-updates.ts`), so nobody loses their place. A switch tried in the background may be cut short (iOS suspends a home-screen app at once), so each resume first switches to a version still waiting (`registration.waiting`), before anything is tapped, and only then looks for a newer one (LF-69).
- **Actions.** Each action is queued in the outbox with a client-generated id, which doubles as the idempotency key for `POST /v1/interactions` (the server answers `duplicate` for an id it already has). The outbox is sent when the app opens, right after each new action, and when the device comes back online (`online` event), in requests of 50 (inside the contract's 100 and the API's 16 KiB body limit), one send at a time. Offline, a missing route, rate limiting or a server error leave the actions queued for the next trigger. Actions the server refuses as invalid or too large are moved, with the reason, to `lf.outbox.rejected.v1` (only those its field errors name, when it names any) so one bad action cannot block the queue.
- **Library** (LF-20, LF-58, LF-68).
  - **What it lists:** three places, from `GET /v1/library`. **Unread** (the default) holds every card from an earlier day that you have not finished or saved, opened, skipped or not ("Opened 12 December" or "Not opened yet"); it builds up day after day. Today's cards are not in it until the next batch arrives. **Saved** holds what you saved, whatever its stage, and **Done** holds what you finished. The filter is kept on the device; a filter kept from before (Read, All) falls back to Unread.
  - **Finite list:** older items load only on "Show older"; nothing loads on scroll.
  - **Opening:** records `open` outside any batch, which counts as a revisit, and reads the item in the reader. There, Done records `done` and "Remove from Library" records `unsave`; both return to the Library.
  - **Offline:** actions wait in the outbox like Today's, and the list applies the queued ones at once (`withPendingActions`). An item a queued action moves to another filter is taken from that filter's cached pages. Once the outbox is sent, the Library is fetched again.
  - **Fixture build:** an in-memory Library (`fixture-library.ts`) follows the actions sent, as the server would.
- **Done** (LF-21).
  - **Saved today:** the titles of today's saves, which wait in the Library ("Review a saved item").
  - **Worth revisiting:** at most one older item, the longest-waiting saved item never opened, shown when it was saved more than three days ago (`GET /v1/library?state=saved&order=oldest`). "Open" records `open` outside any batch and reads it.
  - **Back to today's cards** (LF-68): Done, and "See you tomorrow" after Close, lead back to the first card. Today's batch stays readable until the next one; there is still nothing beyond it.
  - **Offline:** the first page of each Library view is kept on the device (`lf.library-cache.v1`), so Done and the Library show offline.
- **Reader** (LF-46). "Read" (or Enter, or a tap) on a library card opens it in the reader, a lazy-loaded screen over the current tab, and records `open`. A card shows what you will learn, the explanation, an example, the takeaway and its sources; a card written with the reader blocks (LF-60) shows the explanation and example as running text, then Key idea, Why it matters, Try it, and Remember this with an optional Quick check that says whether a pick was right (nothing is recorded). A lesson goes section by section with its progress (its Key idea before the first section, Remember this and Try it after the last), then its questions, whose answers show on request. "Read first" (prerequisites) and "Go deeper" (related) open within the reader, and Back walks back through them. Done (a card) or Finish lesson records `done` on the batch card and returns to Today; Close returns without it. Content reached through a link records nothing, since it has no batch card. Content is fetched with `GET /v1/content/:id` and the last 30 opened are kept on the device for offline reading.
- **Explore** (LF-45, LF-54; was Subjects until LF-56). The Explore tab has "Subjects you follow", one tile per subject in the catalogue (`SUBJECTS` in `libs/shared`), saved with `PUT /v1/subjects`, then the batch's size and time. The daily build draws Learning Feed's published cards and lessons from them; the library is the only source since LF-54. A library card on Today shows its subject, its type and its read time. Today without subjects says "Nothing to build from yet" and points here.
- **Studio** (editors only, LF-42). The tab appears when `GET /v1/me` says the caller is an editor; the server checks the role on every Studio request regardless. The screen is its own chunk (`React.lazy`) and is left out of the service worker precache, so readers never download it. It has:
  - the queue (filters by state and subject, a page at a time) and an "Add a concept" form;
  - a review view: the draft editor (fields checked with the shared schema, server field errors next to the same fields), the automated check results, the sources with each claim's quote highlighted (`highlight-quotes.ts`), and the history;
  - actions that each take a second step: approve and archive confirm (focus moves to the confirming button), reject asks for a reason, and "Send back for a rewrite" asks for a note.

  Saving sends the draft's ETag; an edit made elsewhere is never overwritten, and the editor is offered a reload. On the fixtures the caller is an editor, and adding a concept writes a fixture draft at once (`fixture-studio-source.ts`), checked with the real `checkDraft`.

- **Onboarding.** Two steps: pick one or more subjects from the catalogue and a daily pace (5, 10 or 15 minutes, `PacePicker` in `src/ui`), then add to home screen. "Start reading" saves both with `PUT /v1/subjects` and `PATCH /v1/settings`; both replace state, so a retry is safe, and a failure is shown above the button. The device keeps only that onboarding is done and the pace (`lf.onboarding.v1`); records from before LF-59 (a batch size) and LF-54 (topic ids) still read. Explore lists the followed subjects under You follow and the rest under More subjects (grouped by what is saved, so a tile stays put until Save), then the pace, refresh time and time zone.
- **Look** (LF-56, "Quiet Editorial"). Tokens in `src/styles/theme.css` (light and dark): a cream canvas, one deep green accent kept for action, selection and progress, Source Serif 4 for content and Inter for the interface, both self-hosted through `@fontsource-variable` (OFL) so the app makes no font requests to third parties; only their Latin files are precached. Shared primitives in `src/styles/base.css`: buttons (primary, secondary, text), 48 px icon buttons, chips, tiles (toggle choices), a segmented control (one choice of a few, over real radios), inputs and the toast. The focus ring uses the accent, because the design's amber is under 3:1 on the canvas. After Save, a toast says "Saved to Library" with Undo, which records `unsave` and puts the card back on screen.
- **Layout.** The screen scrolls inside the shell, above the tab bar, so the bar never covers content.
- **Where a card stands** (LF-70). Each Today card has a small chip saying where it ends up in the Library: **Done** (filled, with a tick) once finished in the reader, here or anywhere (`done` from `GET /v1/today`); else **Saved**; else **Not done**, opened, skipped or not, which goes to Unread after today. A card finished on this device shows Done at once (`doneItemIds` in the stored progress, written by the reader). Saved comes from the server's answer with the actions still in the outbox applied on top (`decisionFor`); an action on Today also updates the cached answer at once, and Today is asked again once queued actions are sent. Nothing about saves is kept in the stored progress, so a save removed elsewhere never lingers (LF-71).
- **Input.** Swipe up next, down previous, tap open; sideways swipes do nothing (they saved by accident, LF-67), so Save is the bookmark button and Skip is in the … menu. Keys: `j`/`↓` next, `k`/`↑` previous, `s`/`→` save, `x`/`←` skip, `Enter`/`o` open. Previous and Next buttons sit on the card for screen-reader users.
- **No pull-to-refresh, no "load more".** `overscroll-behavior: none` on the page; the last card turns the progress into Finish, and moving past it shows Done.
- **Accessibility.** Contrast of every colour token pair is checked in both schemes by `src/styles/theme.test.ts`; the Playwright journey runs axe on Onboarding, Today and Done, in light and dark.

## Stored on the device

| Key                     | What                                                                      |
| ----------------------- | ------------------------------------------------------------------------- |
| `lf.onboarding.v1`      | First-run choices (the pace); its presence means onboarding is done       |
| `lf.today-cache.v1`     | Today's batch, for instant and offline opening                            |
| `lf.content-cache.v1`   | The 30 cards and lessons opened most recently, for offline reading        |
| `lf.library-filter.v1`  | The Library's filter (Unread, Saved or Done)                              |
| `lf.library-cache.v1`   | The first page of up to 8 Library views, for the Library and Done offline |
| `lf.today-progress.v1`  | Current card and decisions for today's batch                              |
| `lf.outbox.v1`          | Actions not yet sent (at most 1000, oldest dropped first)                 |
| `lf.outbox.rejected.v1` | Actions the server refused as invalid, with the reason (at most 1000)     |
| `lf.reflection.v1`      | The Done screen's reflection for today's batch                            |

Every value is validated with zod when read; an invalid one is moved to `<key>.invalid` with a warning instead of being dropped.
