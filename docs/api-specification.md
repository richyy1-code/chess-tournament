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
