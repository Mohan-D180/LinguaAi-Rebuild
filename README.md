# LinguaAI

LinguaAI is a full-stack language-learning app for spoken conversation practice, grammar feedback, and personal progress tracking.

## Features

- React and Vite speaking-practice interface with Piper neural voice and browser speech fallback.
- Express API with registration, sign-in, and user-specific learning records.
- PostgreSQL storage for accounts, conversations, turns, grammar corrections, and mastery status.
- Dashboard with practice activity, grammar progress, and recent corrections.
- Neon Realtime updates for the authenticated learner's dashboard.
- Gemini model fallback for transient failures, rate limits, timeouts, and unavailable models.
- Vercel deployment support for the static frontend and Express API.

## Requirements

- Node.js 20 or later
- PostgreSQL 14 or later (Neon is supported)
- A Google AI Studio API key, unless Neon AI Gateway has an enabled Gemini model

## Local development

Install dependencies and create a private environment file:

```powershell
npm install
Copy-Item .env.example .env
```

Set the required values in `.env`:

- `DATABASE_URL`: PostgreSQL connection string used by the app. A pooled Neon URL is suitable for app requests.
- `JWT_SECRET`: a unique, long random secret.
- `GEMINI_API_KEY`: Google AI Studio key for direct Gemini access or fallback.
- `GEMINI_MODEL` and `GEMINI_FALLBACK_MODELS`: optional model IDs and fallback order.

Never commit `.env` or paste credentials into source code. `.env.example` contains placeholders only.

Apply the schema and start the application:

```powershell
npm run migrate
npm run dev
```

Open <http://localhost:5173>. Vite proxies `/api` requests to the Express API on port `4000`.

The migration command prefers `DATABASE_URL_UNPOOLED` for direct connections when available. Runtime database traffic uses `DATABASE_URL`.

## Neon setup

The repository includes a Neon project link and service policy. With the Neon CLI installed and authenticated, run:

```powershell
neon deploy
npm run migrate
```

The CLI writes Neon connection, AI Gateway, and Realtime variables to the existing `.env` file. Keep this file private. The application uses:

- `DATABASE_URL` for pooled PostgreSQL application traffic.
- `DATABASE_URL_UNPOOLED` for migrations.
- `NEON_AI_GATEWAY_BASE_URL` and `NEON_AI_GATEWAY_TOKEN` for branch-scoped Gemini model discovery and inference.
- `NEON_REALTIME_URL` and `NEON_REALTIME_SECRET` to create sealed, user-filtered live dashboard queries. The secret remains server-side.

The app uses enabled Gemini models from the Neon AI Gateway when available, then falls back to `GEMINI_API_KEY`. Neon AI Gateway inference may require account credits; credits are not purchased automatically.

## Authentication and learning data

Registration requires a name, email, profession, phone/WhatsApp contact, and password. Passwords are hashed before storage. Sessions use JWTs, and protected APIs scope dashboard data and mistake updates to the authenticated user.

Successful tutor turns and structured grammar corrections are stored in PostgreSQL. Dashboard summaries include conversation and turn counts, correction-free turns, active days, weekly activity, category progress, and recent corrections.

## Gemini failover

The default Google AI Studio model order is `gemini-3.5-flash-lite`, then `gemini-3.1-flash-lite`. Requests time out after 15 seconds. Rate limits, unavailable models, timeouts, connection interruptions, and transient service errors move to the next configured model. Failed models are temporarily skipped for subsequent requests in the same API instance.

Set `GEMINI_MODEL` for the preferred model and `GEMINI_FALLBACK_MODELS` for a comma-separated fallback list. If all configured models fail, the API reports an error instead of returning a fabricated response.

## Vercel deployment

Set Vercel's **Root Directory** to the repository root (the folder containing `api/`, `server/`, `package.json`, and `vercel.json`). If it points to `client/`, the static page may deploy without the API function. Vercel builds the frontend with `npm run build`; the rewrite in `vercel.json` sends all `/api/*` routes to the shared `api/index.js` function.

Configure these server-side environment variables in Vercel:

- `DATABASE_URL`
- `DATABASE_URL_UNPOOLED` (recommended for migrations)
- `JWT_SECRET`
- `NEON_REALTIME_URL`
- `NEON_REALTIME_SECRET`
- `NEON_AI_GATEWAY_BASE_URL` and `NEON_AI_GATEWAY_TOKEN`, if using Neon AI Gateway
- `GEMINI_API_KEY` as the direct Gemini provider or fallback
- `GEMINI_MODEL` and `GEMINI_FALLBACK_MODELS`, if overriding defaults

Run `npm run migrate` against the deployment database before using the app. Production startup requires `DATABASE_URL` and `JWT_SECRET`. Keep all credentials server-side; never expose secrets through `VITE_` variables.

If an API request returns a Vercel HTML error page instead of JSON, confirm the Root Directory is the repository root, verify that the deployment includes the `api/index.js` function, and check Vercel Function Logs. The health endpoint reports missing `DATABASE_URL` or `JWT_SECRET` as JSON; add those variables to the Vercel deployment environment and redeploy.

## API

- `GET /api/health` — API and service configuration status.
- `POST /api/auth/register` — create an account and issue a token.
- `POST /api/auth/login` — authenticate and issue a token.
- `GET /api/dashboard` — authenticated learning metrics and insights.
- `GET /api/dashboard/live-query` — issue an authenticated sealed Realtime query.
- `PATCH /api/mistakes/:id` — update the authenticated user's mastery status.
- `POST /api/chat` — generate, store, and analyze a tutor turn.

Protected routes use `Authorization: Bearer <token>`.

## Commands

- `npm run dev` — start the API and Vite development server.
- `npm run build` — create the production frontend in `dist/`.
- `npm run start` — start the Express API.
- `npm run migrate` — apply pending PostgreSQL migrations.
- `npm run check` — check server JavaScript syntax.
- `npm test` — run model-failover, gateway-selection, and tutor-response tests.
