import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from './app.ts';
import { loadEnv } from './env.ts';
import { disabledAuth } from './middleware/auth.ts';
import type { Db } from '@ct/database';

const base = { corsOrigins: ['http://localhost:5173'], db: {} as Db, auth: disabledAuth };

describe('GET /api/health', () => {
  it('is ok when the database is up', async () => {
    const app = createApp({ ...base, checkDatabase: async () => true });
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.services).toEqual({ database: 'up', redis: 'not_configured' });
  });

  it('is degraded (503) when a dependency is down', async () => {
    const app = createApp({ ...base, checkDatabase: async () => false, checkRedis: async () => true });
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body.services.database).toBe('down');
  });

  it('returns 404 JSON for unknown routes', async () => {
    const app = createApp({ ...base, checkDatabase: async () => true });
    const res = await request(app).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('not_found');
  });
});

describe('auth guards without a provider', () => {
  it('rejects /api/me and /api/admin as unauthenticated', async () => {
    const app = createApp({ ...base, checkDatabase: async () => true });
    expect((await request(app).get('/api/me')).status).toBe(401);
    expect((await request(app).get('/api/admin/whoami')).status).toBe(401);
  });
});

describe('loadEnv', () => {
  it('requires DATABASE_URL and applies defaults', () => {
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
    const env = loadEnv({ DATABASE_URL: 'postgres://u:p@localhost:5432/db' });
    expect(env.PORT).toBe(3001);
    expect(() => loadEnv({ DATABASE_URL: 'postgres://u:p@localhost:5432/db', CLERK_SECRET_KEY: 'nope' })).toThrow(/CLERK_SECRET_KEY/);
    expect(loadEnv({ DATABASE_URL: 'postgres://u:p@localhost:5432/db', CLERK_SECRET_KEY: '', REDIS_URL: '' }).CLERK_SECRET_KEY).toBeUndefined();
    expect(() => loadEnv({ DATABASE_URL: 'postgres://u:p@localhost:5432/db', DEV_AUTH: 'true', NODE_ENV: 'production' })).toThrow(/DEV_AUTH/);
    expect(loadEnv({ DATABASE_URL: 'postgres://u:p@localhost:5432/db', DEV_AUTH: 'true' }).DEV_AUTH).toBe(true);
  });
});

describe('abuse limits', () => {
  it('rate limits /api per address but never the health check', async () => {
    const app = createApp({ ...base, checkDatabase: async () => true, limits: { perMinute: 3, writesPerMinute: 1 } });
    for (let i = 0; i < 3; i++) expect((await request(app).get('/api/me')).status).toBe(401);
    const limited = await request(app).get('/api/me');
    expect(limited.status).toBe(429);
    expect(limited.body.error).toBe('rate_limited');
    for (let i = 0; i < 5; i++) expect((await request(app).get('/api/health')).status).toBe(200);
  });

  it('allows fewer writes than reads', async () => {
    const app = createApp({ ...base, checkDatabase: async () => true, limits: { perMinute: 100, writesPerMinute: 2 } });
    expect((await request(app).post('/api/me/notifications/read')).status).toBe(401);
    expect((await request(app).post('/api/me/notifications/read')).status).toBe(401);
    expect((await request(app).post('/api/me/notifications/read')).status).toBe(429);
    expect((await request(app).get('/api/me')).status).toBe(401);
  });

  it('refuses oversized JSON bodies', async () => {
    const app = createApp({ ...base, checkDatabase: async () => true });
    const res = await request(app).post('/api/me/notifications/read').set('content-type', 'application/json').send(JSON.stringify({ x: 'a'.repeat(40_000) }));
    expect(res.status).toBe(413);
  });
});

describe('socket event budget', () => {
  it('lets a burst through, refuses floods, then asks to drop the socket', async () => {
    const { socketBudget } = await import('./lib/limits.ts');
    const b = socketBudget(10, 5, 3);
    expect([1, 2, 3, 4, 5].map(() => b.take())).toEqual([true, true, true, true, true]);
    expect(b.take()).toBe(false);
    expect(b.take()).toBe(false);
    expect(b.take()).toBe('kick');
  });
});
