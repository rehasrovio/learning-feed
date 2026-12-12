# Runbook: rotate keys

Every secret lives in exactly the places listed here and nowhere in the repository. Rotate one when it may have leaked (pasted somewhere, a laptop lost, a secret-scan alert), and otherwise once a year.

| Secret               | Lives in                                                                | Rotating it means                                                   |
| -------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `AUTH_SECRET`        | Vercel (Production)                                                     | Everyone is signed out (it encrypts the session cookie)             |
| `AUTH_GOOGLE_SECRET` | Vercel (Production); Google Cloud console                               | Sign-in is briefly unavailable between the two steps                |
| `GEMINI_API_KEY`     | GitHub repository secret                                                | Gemini drafting fails until the new key is in place                 |
| Neon password        | Inside `DATABASE_URL`: Vercel (Production) and GitHub repository secret | The API and the jobs fail until both hold the new connection string |

After changing a Vercel variable, **redeploy**: Vercel dashboard > Deployments > the current production deployment > **...** > **Redeploy**. Variables are read when a deployment is built and when its function starts, and an existing deployment keeps the old values.

Keep `.env.local` (never committed) in step if you use it.

## AUTH_SECRET

1. Generate a new value: `openssl rand -base64 32`.
2. Vercel > the project > Settings > Environment Variables > `AUTH_SECRET` > Edit, paste, Save (Production only).
3. Redeploy (above).
4. Open the app and sign in again. Actions taken while signed out wait on the device and are sent after sign-in.

Rotating `AUTH_SECRET` is also how to end every session at once.

## Google client secret (AUTH_GOOGLE_SECRET)

1. Google Cloud console (the personal account) > the Learning Feed project > **Google Auth Platform** > **Clients** > the web client.
2. **Add secret**. Copy the new secret.
3. Vercel > Settings > Environment Variables > `AUTH_GOOGLE_SECRET` > Edit, paste, Save. Redeploy.
4. Sign out and sign in again to prove the new secret works.
5. Back in the Google client, **disable**, then **delete**, the old secret.

The client id (`AUTH_GOOGLE_ID`) does not change. If the whole client must be replaced, create a new web client with the same redirect URI (`https://<production domain>/api/auth/callback/google`), then update both variables.

## Gemini API key (GEMINI_API_KEY)

1. Google AI Studio (https://aistudio.google.com/apikey) > **Create API key** in the same project (it stays on the free tier: no billing account).
2. GitHub > the repository > Settings > Secrets and variables > Actions > `GEMINI_API_KEY` > Update.
3. With Gemini drafting on (`CONTENT_DRAFTING` is `gemini`): GitHub > Actions > **Content** > Run workflow; it should end green.
4. AI Studio: delete the old key.

The key is used only by the `generate-content` job, which is paused while drafting runs through files; the web app and the API never see it.

## Neon password (DATABASE_URL)

1. Neon console > the project > **Roles** (Branches > the default branch > Roles) > the app's role > **Reset password**. Neon shows the new connection strings; the old password stops working at once.
2. Copy both forms from **Connect**: the pooled string (host with `-pooler`) and the direct one.
3. Vercel > Settings > Environment Variables > `DATABASE_URL` > Edit, paste the pooled string, Save. Redeploy.
4. GitHub > Settings > Secrets and variables > Actions > `DATABASE_URL` > Update with either string.
5. Check: signed in to the app in the browser, `https://<production domain>/api/ready` answers `ready`; GitHub > Actions > **Migrate** > Run workflow (direction `up`) ends green.

Between step 1 and steps 3–4 the API and the jobs cannot reach the database; scheduled runs in that gap fail and the next ones catch up ([scheduled-workflows.md](scheduled-workflows.md)).
