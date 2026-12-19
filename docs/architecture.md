# Architecture

## Subsystems

| Subsystem | Responsibility | Lives in |
|---|---|---|
| Frontend | Player and admin UI (React, Vite, Tailwind) | `apps/web` |
| Player system | Profiles, registration, dashboards | `apps/web`, `apps/api/src/modules/users`, `registrations` |
| Admin system | Tournaments, monitoring, control | `apps/web`, `apps/api/src/modules/tournaments` |
| Tournament engine | Pairings, standings, qualification, brackets. Pure and fully unit-tested | `packages/tournament-engine` |
| Scheduling engine | Sessions, clocks, availability, conflicts | `apps/api/src/modules/scheduling`, `apps/workers/src/scheduling` |
| Chess engine | Legal moves (chess.js), Stockfish analysis | `packages/chess-engine`, `apps/workers/src/stockfish` |
| Fair-play engine | Anomaly detection and review | `apps/api/src/modules/fairplay`, workers |
| Data | PostgreSQL (Drizzle), Redis (BullMQ) | `packages/database`, `apps/workers` |

The scheduling engine decides when games start. The chess engine decides whether moves are legal. The tournament engine has no I/O: the API and workers call it and persist the results. The web app displays decisions and the API enforces them.

## Repository layout

```
apps/
  web/        React + Vite + Tailwind; chessground board
  api/        Express + Socket.IO; REST under /api, realtime on /socket.io
  workers/    BullMQ consumers (tournament jobs, scheduling, Stockfish, notifications)
packages/
  shared-types/       Enums, rule constants, API and socket types (no runtime deps)
  chess-engine/       chess.js wrapper used by both browser and server
  tournament-engine/  Pure tournament rules
  validation/         zod input schemas shared by forms and API
  database/           Drizzle schema, migrations, client
  fair-play/          Pure metrics: engine match rate, centipawn loss, risk thresholds
docs/
```

Workspace packages export TypeScript source. Vite compiles them for the web app, and tsup bundles them into `apps/api/dist` and `apps/workers/dist`.

## Real-time games (milestone 4)

The server is authoritative. A move goes from the browser to the server, which checks the turn, the legality and the official clock. It then saves the move with a timestamp and broadcasts the new position and clock state. The browser only draws the countdown from the server's values: remaining time per side, the side to move and the time of the last clock transition. It never reports remaining time to the server.

Each game record holds a unique id, two authenticated player ids, its tournament and round, the starting position, an ordered move history with timestamps, the result, the final FEN and a PGN. The `moves` primary key `(game_id, ply)` rejects duplicate submissions.

## Tournament runner (milestones 5 and 6)

`apps/api/src/modules/runner/runner.ts` moves every tournament forward with no admin steps. It runs on a 5-second loop and right after any game finishes. Each pass reads the database and does whatever is due, so passes are idempotent and safe after a restart:

1. At the registration deadline it closes registration, drops surplus rounds and either starts the league or cancels the tournament (fewer than 4 players).
2. In the league it publishes each Swiss round (pairings, byes and games scheduled at the round's session start). When every game of a round is over it rebuilds the standings.
3. After the last league round it picks the qualifiers, releases the other players' reserved sessions and seeds the bracket.
4. In the knockout it creates game 2 and game 3 of each match in their own sessions, adds an Armageddon game in the reserve slot when a match is tied 1.5–1.5, advances the winner, frees the loser's later sessions and seeds the next round. After the final it marks the tournament completed.
5. Any scheduled game whose start time has passed is started on the game server, which starts both clocks. A player who never shows up loses on time.

Games always start at their session time, even when the previous game finished early. Publishing a round and seeding the bracket take row locks, so a second API instance can't do them twice.

## Fair play (milestone 7)

`apps/api/src/modules/fairplay/analyzer.ts` analyses each finished tournament game once, in the API process, one game at a time. It runs Stockfish 19 (the single-threaded WASM build from the `stockfish` npm package) as a child process over UCI, replays the moves, and evaluates each position after the opening. `@ct/fair-play` turns the evaluations into per-side statistics and a risk level. Results go to `game_analyses` (one row per game), and flags go to `fair_play_reports` with the move-by-move evidence. A 60-second loop picks up games missed during a restart. `FAIR_PLAY_DEPTH` sets the search depth (0 turns analysis off).

Admins review reports and appeals in the admin page. Upholding a report disqualifies the player in one transaction and then nudges the tournament runner.

## Data

Game records are the source of truth. `standings` is a cache rebuilt from verified results. See `packages/database/src/schema.ts` for the schema. Migrations live in `packages/database/migrations` and are generated with `npm run db:generate`.

## Stack

TypeScript everywhere. React + Vite + Tailwind, Node + Express + Socket.IO, PostgreSQL + Drizzle, Redis + BullMQ, chess.js, Stockfish, Clerk for auth, Vitest + Playwright for tests, Render for hosting. GitHub Pages only serves the static practice board and docs.

## Deployment

`render.yaml` defines the API and Postgres on Render's free plan; the web app is served by GitHub Pages and calls the API at the `VITE_API_URL` repository variable. A scheduled workflow keeps the free API awake. Workers and Redis come back when the workers do real jobs. CI (`.github/workflows/ci.yml`) typechecks, migrates a fresh Postgres, tests and builds every PR.
