# API specification

Base path `/api`. JSON bodies. Times are ISO 8601 UTC.

## Health

`GET /api/health` returns `200` when every configured dependency is up, otherwise `503`.

```json
{
  "status": "ok",
  "version": "abc1234",
  "time": "2026-12-19T18:00:00.000Z",
  "services": { "database": "up", "redis": "up" }
}
```

`redis` is `"not_configured"` when `REDIS_URL` is unset.

## Realtime

Socket.IO at `/socket.io`. Event types are in `packages/shared-types`.

| Direction | Event | Payload |
|---|---|---|
| server → client | `server:hello` | `{ time }` on connect |
| server → client | `game:state` | `GameView` after every change, to everyone in the game's room |
| client → server | `client:ping` | ack `{ time }` |
| server → client | `game:chat` | `ChatMessage` to the game's room (spectators' messages go only to other spectators while the game is live) |
| server → client | `notify` | `AppNotification`, to the signed-in user's own room |
| client → server | `game:join` | `{ gameId }` → ack `{ ok, view, color }`. Anyone for tournament games; friendly games need a player or admin. At most 20 games per connection (`too_many_games`) |
| client → server | `game:chat` | `{ gameId, text }` → ack `{ ok, message }`. Signed in and joined. Up to 300 characters; 5 per 10 s and 1 per second (`rate_limited`) |
| client → server | `game:leave` | `{ gameId }` |
| client → server | `game:move` | `{ gameId, ply, uci }` → ack `{ ok, view }` or `{ ok: false, error }` |
| client → server | `game:resign` | `{ gameId }` → ack |
| client → server | `game:draw:offer` | `{ gameId }` → ack. Offers a draw, or accepts the opponent's pending offer. One offer per move you make (`already_offered`, `offer_limit`) |
| client → server | `game:draw:respond` | `{ gameId, accept }` → ack. Accepts (game ends `1/2-1/2`, `draw_agreement`) or declines. Moving instead of answering also declines. `GameView.drawOffer` shows the pending side (`no_offer`) |

Sockets authenticate with `auth: { token }` in the handshake, using the same token as REST. Abuse limits: browsers may connect only from the site's own origin, 40 connections per address, 16 KB per message, and an event budget of 10 a second (bursts of 30). Over budget, events are refused with `rate_limited`; a client that keeps flooding is disconnected. Move errors are `illegal`, `not_your_turn`, `stale` (the position changed; `ply` must equal the number of moves played), `not_in_progress`, `flagged` and `forbidden`. Resubmitting the move just accepted returns the current state and doesn't create a duplicate. The `moves (game_id, ply)` primary key backs this up.

## Authentication

Clerk issues session tokens. The browser sends `Authorization: Bearer <token>`. The API maps the Clerk user to a local `users` row, creating it on first sign-in or linking a pre-provisioned row with the same email. **Roles come only from our database.** Nothing the client sends can change them.

| Status | Meaning |
|---|---|
| 401 `unauthenticated` | No valid session |
| 403 `forbidden` | Signed in but not allowed (for example, a player calling an admin route) |

### `GET /api/me`

Returns the signed-in user: `{ id, email, username, role, bio, avatarUrl, timeZone, createdAt }`.

### `PATCH /api/me/profile`

Body (all optional): `username` (3 to 24 of `a-z 0-9 _`), `bio` (≤500 chars or null), `avatarUrl` (https or null), `timeZone` (IANA). Unknown fields such as `role` are rejected with 400. A taken username returns 409 `username_taken`. Returns the updated user.

### `GET /api/admin/whoami` (admin)

Returns `{ id, role }`. This is a placeholder for the milestone 3 admin API.

## Provisioning administrators

Admins are granted from the command line with database access. Each grant or revoke is written to `audit_logs`.

```sh
npm run admin:grant -w @ct/api -- --email you@example.com --reason "Founding admin"
npm run admin:grant -w @ct/api -- --email someone@example.com --reason "..." --actor you@example.com
npm run admin:grant -w @ct/api -- --email someone@example.com --reason "..." --revoke
```

On a host without a shell (such as Render's free plan), set `ADMIN_EMAILS` on the API to a comma-separated list of sign-in emails. A listed user becomes an admin on their next request, and the grant is audited as `admin.grant`. Removing an email from the list doesn't revoke the role; use `--revoke` for that.


## Tournaments

### Public

| Method | Path | Notes |
|---|---|---|
| GET | `/api/tournaments` | Non-draft tournaments: `{ id, name, status, startsAt, registrationClosesAt, maxParticipants, leagueRounds, registered, isRegistered }` |
| GET | `/api/tournaments/:id` | Adds `description`, `settings`, `players [{id, username}]` and `schedule [{type, round, slot, startsAt, endsAt}]`, `standings [{playerId, username, points, gamesPlayed, hadBye, tiebreaks, rank, qualified}]` and `rounds [{type, round, completed, pairings [{id, board, whitePlayerId, blackPlayerId, status, winnerId, games [{id, gameNumber, kind, status, result, whitePlayerId, blackPlayerId, scheduledStart}]}]}]`. Drafts are visible to admins only |

### Players (signed in)

| Method | Path | Errors (409 unless noted) |
|---|---|---|
| POST | `/api/tournaments/:id/registration` | `invalid_status`, `registration_closed`, `already_registered`, `full`, `schedule_conflict` (with `details.conflicts`), 403 `disqualified` |
| DELETE | `/api/tournaments/:id/registration` | `invalid_status`, `not_registered`. Only while registration is open |

When registration succeeds, the player holds every session: league sessions as `confirmed`, and knockout sessions as `provisional`.

### Admin

Every action is written to `audit_logs` with the admin and time. Bodies may include an optional `reason` note (up to 500 chars).

| Method | Path | Notes |
|---|---|---|
| GET | `/api/admin/tournaments` | Includes drafts |
| POST | `/api/admin/tournaments` | `{ name, description?, registrationClosesAt, startsAt, maxParticipants (4 to 1024), leagueRounds?, timeControl? { minutes, increment } }`. Creates a draft. The time control sets the session length and Armageddon clocks |
| PATCH | `/api/admin/tournaments/:id` | Times, size, round override and time control can change only in draft. Name and description can change until the tournament ends |
| POST | `/api/admin/tournaments/:id/open` | Draft → registration open. Lays out and stores the full schedule for `maxParticipants` |
| POST | `/api/admin/tournaments/:id/close` | Locks the field and returns `{ participants, canStart }`. Drops surplus rounds (trailing league rounds, leading knockout rounds). Session times never move |
| POST | `/api/admin/tournaments/:id/cancel` | Releases all reservations, calls off scheduled games; the runner stops live ones |
| DELETE | `/api/admin/tournaments/:id` | Deletes the tournament and everything in it. `409 still_running` for league, knockout or suspended (cancel first), `409 game_in_progress` |

### Lifecycle

`draft → registration_open → registration_closed → league → knockout → completed`. A tournament can be `cancelled` from any state before `completed`. `suspended` is reserved for outages (milestone 6).

## Development sign-in

With `DEV_AUTH=true` (refused when `NODE_ENV=production`), `Authorization: Bearer dev:<name>` signs in as `<name>`. The web app offers a name box when built in dev mode with `VITE_DEV_AUTH=true`. Browser tests (`npm run test:e2e`) use this.


## Games

| Method | Path | Notes |
|---|---|---|
| GET | `/api/games/:id` | `{ view, color }`. Public for tournament games; friendly games need a player or admin. `view.watchers` counts spectators |
| GET | `/api/games/live` | Tournament games in progress (public) |
| GET | `/api/games/:id/review` | Players and admins: engine review (`status` none, pending, ready or failed), plus the caller's notes |
| POST | `/api/games/:id/review` | Players and admins: start the review of a finished game (202). Runs once per game |
| PUT | `/api/games/:id/notes/:ply` | `{ text }` (up to 2000 chars, empty deletes). Private to the caller. Ply 0 is the whole game |
| GET | `/api/me/games` | The signed-in user's last 50 games |
| GET | `/api/games/:id/chat` | The chat so far. During play, players don't see spectators' messages |
| GET | `/api/admin/games/unsettled` | Admin: tournament games abandoned by both players, in running tournaments |
| POST | `/api/admin/games/:id/result` | Admin: `{ result }` (`1-0`, `0-1`, `1/2-1/2`). Settles one of those (`409 not_unsettled` otherwise); the tournament carries on |
| POST | `/api/dev/games` | Only with `DEV_AUTH`: `{ white, black, minutes?, startInMs? }` starts a friendly game now or after a delay (browser tests and the load test) |

## Players and notifications

| Method | Path | Notes |
|---|---|---|
| GET | `/api/players/:username` | Public stats: results (overall, as White, as Black), best winning streak, tournaments, last 20 games |
| GET | `/api/me/notifications` | The signed-in user's notifications, newest first |
| POST | `/api/me/notifications/read` | `{ ids? }`. Marks those (or all) read |
| GET | `/api/push/key` | `{ publicKey }`: the VAPID public key, or null when device notifications aren't configured |
| POST | `/api/me/push` | A browser `PushSubscription` (`{ endpoint, keys: { p256dh, auth } }`). Turns on device notifications for this browser |
| DELETE | `/api/me/push` | `{ endpoint }`. Turns them off |

Every new notification also goes, through Web Push, to each device the player turned it on for, so it shows on their phone or computer even when the site is closed. This needs `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` on the API (generate once with `npx web-push generate-vapid-keys`). On iPhone and iPad, browsers only allow it once the site is added to the Home Screen.

| Method | Path | Body / response |
|---|---|---|
| GET | `/api/me/email` | `{ available, on, email }`: whether the server sends email, and the player's choice |
| PUT | `/api/me/email` | `{ on: boolean }`. Turns announcement emails on or off for this account |
| GET | `/api/admin/announcements` | Admin. `{ available, recipients, remainingToday }` |
| POST | `/api/admin/announcements` | Admin. `{ subject, message, test? }` → `{ sent, failed, overLimit }`. Emails the announcement to every player with email on (or only to the admin with `test: true`). Audited |

Email is for announcements an admin writes and sends from the admin page, plus two automatic emails: a welcome to each new player with how to turn on notifications on a computer, Android and iPhone, and a reminder 15 minutes before a tournament starts (each registered player is emailed and gets an in-app notice), with the start time in their own time zone. It goes through Brevo's transactional API and needs `BREVO_API_KEY` and `EMAIL_FROM` (a sender verified in Brevo) on the API. `EMAIL_DAILY_LIMIT` (default 280) caps a UTC day under Brevo's free 300; players over the cap are reported so the admin can send again the next day. Test addresses (`.local`, `.test`, `example.com`) are skipped.

## Rate limits

Per client address, on every `/api/*` route except `/api/health`: 300 requests a minute, and 60 writes (POST, PUT, PATCH, DELETE) a minute. Over the limit: `429 { error: "rate_limited" }` with `RateLimit` headers. JSON bodies are capped at 32 KB (`413 too_large`).

## Fair play

| Method | Path | Notes |
|---|---|---|
| GET | `/api/admin/fair-play/reports` | Admin: all reports, open ones first |
| GET | `/api/admin/fair-play/reports/:id` | Admin: report with evidence, game PGN and appeals |
| POST | `/api/admin/fair-play/reports/:id/dismiss` | Admin: `{ reason }` |
| POST | `/api/admin/fair-play/reports/:id/uphold` | Admin: `{ reason }`. Disqualifies the player from that tournament |
| GET | `/api/admin/fair-play/appeals` | Admin: all appeals |
| POST | `/api/admin/fair-play/appeals/:id/decide` | Admin: `{ grant, reason }` |
| GET | `/api/me/fair-play` | Decisions about the signed-in player (upheld, or dismissed after an appeal), without engine evidence |
| POST | `/api/me/fair-play/:id/appeal` | `{ statement }` (20–2000 characters). One appeal per upheld decision |

Every decision is written to the audit log. Deciding twice returns `409 already_decided`.

### How the game server works

- **Authority.** `GameHub` keeps one in-memory copy of each active game and runs operations on a game one at a time. A move is validated with chess.js and charged on the server clock (`packages/chess-engine/src/clock.ts`), then saved (the move row and the clock fields together) before it's broadcast. Browsers draw clocks from `{ whiteMs, blackMs, active, runningSince, serverNow }` and never report time.
- **Time-outs.** A server timer fires when the side to move reaches zero, and the server records the loss.
- **Disconnections.** When a player's last socket closes, a reconnection window starts (2 minutes in games of 5 minutes a side or more, 1 minute in faster ones) and their clock keeps running. If they rejoin, the window clears. If not, the opponent wins by abandonment. If both players are gone, the game is `aborted` with no result, for an admin to review. Players who aren't connected when a game starts get the same window.
- **Restarts.** On boot the API reloads every in-progress game from the database, replays its moves, re-arms the clocks and gives both players a fresh reconnection window. A flag that fell during the downtime is processed immediately.
- **Scaling.** For now, everything runs in a single API process. Running several instances will need the Socket.IO Redis adapter and per-game ownership.
