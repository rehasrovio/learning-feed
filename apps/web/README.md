# @learning-feed/web

The installable web app (PWA): Onboarding on first run, then Today (one card at a time, a real end) and Done, and Sources (add, weight and mute). Library is a tab whose screen arrives later; it says so plainly.

Today it reads only the LF-10 fixtures from `@learning-feed/shared/fixtures`. No API is called yet.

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

| Path                      | What                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| `src/app`                 | The shell (tabs, onboarding gate), service wiring and providers                            |
| `src/data`                | `FeedSource` (the data-layer interface), its fixture implementation, TanStack Query hooks  |
| `src/features/today`      | The Today screen: card, progress, gestures and keys, progress kept on the device           |
| `src/features/done`       | Done: counts, the optional reflection, two exits                                           |
| `src/features/onboarding` | Topics, starter sources, batch size, add to home screen                                    |
| `src/features/sources`    | Sources: the list (type, weight, mute, numbers, last fetch), add by URL, "Show more" pages |
| `src/features/actions`    | The outbox: save/skip/open/more-like-this queued on the device                             |
| `src/platform`            | Device storage, clock, formatting, the install prompt                                      |
| `src/styles`              | Colour tokens (light and dark) and the shared primitives                                   |

- **Data layer.** Screens read server state only through the hooks in `src/data/queries.ts`, which call a `FeedSource`. The fixture source is the only implementation; the API-backed one replaces it in `main.tsx` when `GET /today` (LF-5) and the Topics API (LF-11) exist. `SessionClient` (`src/data/session.ts`) is the interface for sliding the sign-in session through `GET /auth/session`.
- **Offline.** The service worker (vite-plugin-pwa, Workbox) precaches the app shell. Today's batch is also cached on the device (`localStorage`, one day only) and shown at once on the next open while a fresh copy is fetched in the background (the device copy always counts as stale, so every open asks the source); if the source cannot be reached the cached batch is used. Progress through the batch and every action are stored on the device first.
- **Actions.** Each action is queued in the outbox with a client-generated id, which doubles as the idempotency key for `POST /interactions`. Sending the queue (`Outbox.flush`) is written and tested but not wired: it needs the endpoint (LF-5).
- **Sources.** Lists the user's sources a page at a time (20, with "Show more sources"), each with its type, host, items in the last 30 days, saves ("Not tracked yet" until the server counts them), when it was last fetched and the last fetch error. Weight (1–5) and mute are sent as soon as they change; the control shows the requested value while saving and the stored value again if saving fails, with the reason on the row. Adding checks the address with the shared URL schema, then shows the server's reason (no feed, not a channel, already followed) under the field. On the fixtures, sources live in memory and an added URL is named after its host; feed detection is the server's job (`POST /v1/sources`).
- **Layout.** The screen scrolls inside the shell, above the tab bar, so the bar never covers content.
- **Input.** Swipe up next, down previous, right save, left skip, tap open. Keys: `j`/`↓` next, `k`/`↑` previous, `s`/`→` save, `x`/`←` skip, `Enter`/`o` open. Previous and Next buttons sit on the card for screen-reader users.
- **No pull-to-refresh, no "load more".** `overscroll-behavior: none` on the page; the last card turns the progress into Finish, and moving past it shows Done.
- **Accessibility.** Contrast of every colour token pair is checked in both schemes by `src/styles/theme.test.ts`; the Playwright journey runs axe on Onboarding, Today and Done, in light and dark.

## Stored on the device

| Key                    | What                                                      |
| ---------------------- | --------------------------------------------------------- |
| `lf.onboarding.v1`     | First-run choices; its presence means onboarding is done  |
| `lf.today-cache.v1`    | Today's batch, for instant and offline opening            |
| `lf.today-progress.v1` | Current card and decisions for today's batch              |
| `lf.outbox.v1`         | Actions not yet sent (at most 1000, oldest dropped first) |
| `lf.reflection.v1`     | The Done screen's reflection for today's batch            |

Every value is validated with zod when read; an invalid one is moved to `<key>.invalid` with a warning instead of being dropped.
