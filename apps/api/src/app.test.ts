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
