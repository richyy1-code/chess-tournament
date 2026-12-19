# Chess Tournament

An online chess tournament platform: a Swiss league followed by a knockout, played at 15+0 in fixed, synchronized sessions. See [docs/tournament-rules.md](docs/tournament-rules.md) for the rules, [docs/architecture.md](docs/architecture.md) for the design and [docs/roadmap.md](docs/roadmap.md) for progress.

Practice board (static build): https://richyy1-code.github.io/chess-tournament/

## Stack

TypeScript monorepo (npm workspaces): React + Vite + Tailwind and [chessground](https://github.com/lichess-org/chessground) on the web, Node + Express + Socket.IO for the API, PostgreSQL via Drizzle, and Redis + BullMQ for background jobs. chess.js handles move rules.

```
apps/web        apps/api        apps/workers
packages/shared-types  chess-engine  tournament-engine  validation  database
```

## Getting started

Requires Node 22+ and Docker (or local Postgres 16 and Redis 7).

```sh
cp .env.example .env
docker compose up -d     # Postgres + Redis
npm install
npm run db:migrate       # apply migrations
npm run dev              # api :3001, web :5173, workers
```

Open http://localhost:5173. The header shows whether the API, database and Redis are reachable.

Sign-in uses [Clerk](https://clerk.com). Put your app's keys in `.env` (`CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `VITE_CLERK_PUBLISHABLE_KEY`). Without them, the site runs with sign-in turned off. For local work without Clerk, set `DEV_AUTH=true` and `VITE_DEV_AUTH=true` to sign in by typing any name. To make yourself an admin:

```sh
npm run admin:grant -w @ct/api -- --email you@example.com --reason "Founding admin"
```

| Command | What it does |
|---|---|
| `npm test` | All unit tests. Database tests also run when `DATABASE_URL` is set. |
| `npm run test:e2e` | Browser tests (Playwright) against the real API and web app, using dev sign-in |
| `npm run typecheck` | Type-check every workspace |
| `npm run build` | Build web, API and workers |
| `npm run db:generate` | Create a migration after editing `packages/database/src/schema.ts` |

## Deploying

- **CI:** every PR typechecks, migrates a fresh Postgres, runs the tests and builds.
- **Render:** `render.yaml` is a free-plan Blueprint for the API and Postgres. The website stays on GitHub Pages. `.github/workflows/keepalive.yml` pings the API every 10 minutes so the free instance doesn't sleep.
- **GitHub Pages:** pushes to `main` publish the web build (the practice board) via `.github/workflows/deploy.yml`.

## License

GPL-3.0-or-later, because chessground is GPL-3.0.
