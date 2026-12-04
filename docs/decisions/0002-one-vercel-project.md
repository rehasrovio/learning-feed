# 0002. One Vercel project: static web app and the API as one function, built with the Build Output API

- Status: accepted
- Date: 2026-12-04
- Ticket: LF-9

## Context

The web app (Vite PWA) and the API (Hono) must go live at zero cost. The API sends no CORS headers and its session cookie is `SameSite=Lax`, so the browser must reach it on the app's own origin. The repository is an npm-workspaces monorepo whose libraries export TypeScript source (`libs/db`, `libs/shared`), bundled by Vite at build time.

Vercel offers several ways to deploy a Hono API next to a frontend:

- zero-config detection of a Hono entry file, which takes over the whole project;
- a root `api/` directory compiled by Vercel's own Node.js builder;
- Vercel Services (several builds in one project), in beta at the time;
- the [Build Output API](https://vercel.com/docs/build-output-api), where the project's build command writes the deployment itself.

## Decision

- **One Vercel project on the Hobby plan**, one origin: the web app as static files at `/`, the API as one Node.js function answering everything under `/api`. The API is mounted under `/api` in code (`createApp({ basePath })`), so Auth.js' callback is `/api/auth/callback/google`.
- **Build Output API.** `npm run vercel-build` (`tools/vercel-output`) builds the web app, bundles the API with Vite into one CommonJS file with its dependencies, and writes `.vercel/output` (static files, the function and its `.vc-config.json`, routing in `config.json`). The routing and the assembly are plain TypeScript with unit tests.
- The production build points the web app at `/api`; previews use the built-in example data and get no environment variables, so they never touch the one database.
- Migrations are not part of the Vercel build: they run from GitHub Actions on every push to `main` (`migrate.yml`), with the secret already kept there, and stay backward compatible because the two run side by side.

## Consequences

- What is deployed is decided by files in the repository and can be built and inspected locally (`npm run vercel-build`, then `.vercel/output`). No Vercel builder has to understand the monorepo or compile the libraries' TypeScript.
- The function bundle is self-contained (about 1.3 MB); a dependency that needs native code or files at runtime would have to be handled in `apps/api/vite.config.ts`. `pg-native` is excluded on purpose.
- Vercel's framework-specific features (ISR, middleware) are unused; the app needs none.
- Running on Node's `(req, res)` handler through `@hono/node-server` needs the public `https://` URL restored for Auth.js (`withHttpsScheme`), covered by tests.

## Alternatives considered

- **Zero-config Hono.** It treats the whole project as the Hono app; serving the PWA beside it needs Services or a second project.
- **Root `api/` directory.** Vercel's Node builder would have to resolve workspace packages whose entry points are TypeScript source; possible, but its behaviour would only be known on Vercel, and nothing could be checked locally.
- **Vercel Services.** Fits the shape, but is in beta.
- **Two projects (app and API on different domains).** Needs CORS and a cross-site cookie (`SameSite=None`), a weaker security posture for no gain.
