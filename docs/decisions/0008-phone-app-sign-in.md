# 0008. The phone app exchanges a Google or Apple sign-in for a session token

- Status: proposed
- Date: 2026-12-22
- Ticket: LF-83

## Context

Learning Feed is getting an iOS and Android app, in its own repository (`learning-feed-app`). The web app's session is a cookie set at the end of a redirect through Auth.js, which a phone app cannot use well. Apple also expects an app that offers Google sign-in to offer an equivalent private option, such as Sign in with Apple (App Review Guideline 4.8).

## Decision

- The phone signs in with Google's or Apple's own SDK and sends the ID token to `POST /session`.
- The server verifies it with the provider's published keys: signature, issuer, audience, expiry and a verified email. Google tokens must be issued for our existing web client, Apple tokens for `NATIVE_APP_ID`.
- It answers with the same encrypted JWT Auth.js puts in the cookie. The app keeps it in the device's secure storage and sends it as `Authorization: Bearer`, which `requireSession` already reads. Tokens last 90 days and are renewed when the app opens.
- `POST /session/refresh` refuses the browser's cookie, so a script on a page can never read the `HttpOnly` session through it.
- Neither route exists until `NATIVE_APP_ID` is set.

## Consequences

- One session format and one guard for both apps. `ALLOWED_EMAIL`, blocked accounts and the rate limit apply unchanged.
- An account is its email. Someone who hides their email with Apple gets an Apple relay address, and so a separate account from their Google one.
- Like the web's, these sessions cannot be ended one by one: block the account, or rotate `AUTH_SECRET` for everyone.
- `jose`, already installed through Auth.js, becomes a direct dependency of the API.
- Still to do before the App Store: Apple requires an app to revoke its Apple token when an account is deleted.

## Alternatives considered

- **The web sign-in in a browser window inside the app.** Less server code, but a worse experience, and it does not offer Apple.
- **A hosted identity provider.** It would add session management, but also a new vendor and a migration of existing accounts.
- **Session tables with revocable tokens.** Worth having later; it would change the web's sessions too, so it is a separate decision.
