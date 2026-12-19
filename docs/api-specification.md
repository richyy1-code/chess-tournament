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
| client → server | `client:ping` | ack `{ time }` |

## Authentication

Clerk issues session tokens. The browser sends `Authorization: Bearer <token>`. The API maps the Clerk user to a local `users` row, creating it on first sign-in or linking a pre-provisioned row with the same email. **Roles come only from our database.** Nothing the client sends can change them.

| Status | Meaning |
|---|---|
| 401 `unauthenticated` | No valid session |
| 403 `forbidden` | Signed in but not allowed (for example, a player calling an admin route) |

### `GET /api/me`

Returns the signed-in user: `{ id, email, username, role, rating, bio, avatarUrl, timeZone, createdAt }`.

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


## Tournaments

### Public

| Method | Path | Notes |
|---|---|---|
| GET | `/api/tournaments` | Non-draft tournaments: `{ id, name, status, startsAt, registrationClosesAt, maxParticipants, leagueRounds, registered, isRegistered }` |
| GET | `/api/tournaments/:id` | Adds `description`, `settings`, `players [{id, username}]` and `schedule [{type, round, slot, startsAt, endsAt}]`. Drafts are visible to admins only |

### Players (signed in)

| Method | Path | Errors (409 unless noted) |
|---|---|---|
| POST | `/api/tournaments/:id/registration` | `invalid_status`, `registration_closed`, `already_registered`, `full`, `schedule_conflict` (with `details.conflicts`), 403 `disqualified` |
| DELETE | `/api/tournaments/:id/registration` | `invalid_status`, `not_registered`. Only while registration is open |

When registration succeeds, the player holds every session: league sessions as `confirmed`, and knockout sessions as `provisional`.

### Admin

Every action body includes `reason` (3 to 500 chars), which is written to `audit_logs`.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/admin/tournaments` | Includes drafts |
| POST | `/api/admin/tournaments` | `{ name, description?, registrationClosesAt, startsAt, maxParticipants (4 to 1024), leagueRounds? }`. Creates a draft |
| PATCH | `/api/admin/tournaments/:id` | Times, size and round override can change only in draft. Name and description can change until the tournament ends |
| POST | `/api/admin/tournaments/:id/open` | Draft → registration open. Lays out and stores the full schedule for `maxParticipants` |
| POST | `/api/admin/tournaments/:id/close` | Locks the field and returns `{ participants, canStart }`. Drops surplus rounds (trailing league rounds, leading knockout rounds). Session times never move |
| POST | `/api/admin/tournaments/:id/cancel` | Releases all reservations |

### Lifecycle

`draft → registration_open → registration_closed → league → knockout → completed`. A tournament can be `cancelled` from any state before `completed`. `suspended` is reserved for outages (milestone 6).

## Development sign-in

With `DEV_AUTH=true` (refused when `NODE_ENV=production`), `Authorization: Bearer dev:<name>` signs in as `<name>`. The web app offers a name box when built in dev mode with `VITE_DEV_AUTH=true`. Browser tests (`npm run test:e2e`) use this.
