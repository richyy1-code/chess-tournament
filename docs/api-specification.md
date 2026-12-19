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

More endpoints are added milestone by milestone, starting with auth and tournaments.
