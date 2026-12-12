# Open sign-in and blocking accounts

Since LF-61 the API lets any Google account with a verified email sign in, unless `ALLOWED_EMAIL` is set. The switch is in two places: Google's sign-in setup and Vercel's environment.

## Open sign-in to everyone (one time)

Do these in order; until step 3, sign-in stays limited to the one account.

1. **Check the policy pages are live:** `https://<production domain>/privacy.html` and `/terms.html`.
2. **Google Cloud Console › Google Auth Platform:**
   - **Branding:** app name "Learning Feed", user support email, app home page `https://<production domain>/`, privacy policy `https://<production domain>/privacy.html`, terms `https://<production domain>/terms.html`, and the production domain under **Authorised domains**. The support email is the contact address the privacy policy points to.
   - **Data access:** only the default `openid`, `email` and `profile` scopes. These are not sensitive, so Google does not need a security review.
   - **Audience:** **Publish app** (Testing → In production). In Testing, only listed test users can sign in. Google may ask to verify the branding; that takes a few days and sign-in keeps working meanwhile.
3. **Vercel › Project › Settings › Environment Variables:** delete `ALLOWED_EMAIL` from Production (or set it empty), then redeploy the latest production deployment so the function reads the change.
4. **Check:** sign in at the production domain with a second Google account. It goes through onboarding and starts as a reader; `GET /api/v1/me` answers its own email with `role: "reader"`.

To limit sign-in to one account again, set `ALLOWED_EMAIL` back and redeploy.

## A new user's first batch

Batches are built by the hourly `batch.yml` workflow, so a new user waits up to an hour for their first one; Today says it is not ready yet. Building it at the end of onboarding is a follow-up.

## Blocking an account

A blocked account is refused on every request (`403`, "This account is blocked.") and gets no batches; its data is kept. Each change is recorded in `audit_events`.

```sh
npm run user:block -- --email someone@example.org
npm run user:unblock -- --email someone@example.org
```

Both need `DATABASE_URL` in `.env.local` (Neon's direct connection string). The command fails (exit 1) when no account has the email.

## Deleting an account

People delete their own account in **Explore › Account › Delete my account**. It removes every row with their `user_id` and keeps an `account.deleted` audit record without the email. There is no admin delete command yet: for a deletion request by email, ask the person to use the app, and block the account meanwhile if needed.

## Rate limit

Each user may make 120 requests a minute to the data routes; past that the API answers `429` with `Retry-After`. A `rate_limit.exceeded` warning is logged once per user and minute. If real use hits it, raise `REQUESTS_PER_MINUTE` in `apps/api/src/rate-limit/rate-limit.ts`.
