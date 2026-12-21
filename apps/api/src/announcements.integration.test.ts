import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';
import { createApp } from './app.ts';
import { Announcer, type OutgoingEmail } from './modules/notifications/email.ts';
import type { AuthAdapter } from './middleware/auth.ts';

const url = process.env.DATABASE_URL;
const { db, pool } = url ? createDb(url) : ({} as ReturnType<typeof createDb>);
const run = Math.random().toString(36).slice(2, 8);
const domain = `club-${run}.com`;

const fakeAuth: AuthAdapter = {
  middleware: (_req, _res, next) => next(),
  authId: (req) => req.header('x-test-auth') ?? null,
  verifyToken: async (t) => t,
  profile: async (id) => ({ email: `${id}@${domain}`, username: null }),
};
const sent: OutgoingEmail[] = [];
const announcer = url ? new Announcer(db, async (m) => void sent.push(m), { siteUrl: 'https://site.example/app', dailyLimit: 1000 }) : undefined;
const app = url ? createApp({ corsOrigins: [], db, auth: fakeAuth, checkDatabase: async () => true, announcer }) : null;
const who = (name: string) => `a_${name}_${run}`;
const as = (name: string) => ({
  get: (p: string) => request(app!).get(p).set('x-test-auth', who(name)),
  put: (p: string, body?: object) => request(app!).put(p).set('x-test-auth', who(name)).send(body),
  post: (p: string, body?: object) => request(app!).post(p).set('x-test-auth', who(name)).send(body),
});
const mine = () => sent.filter((m) => m.to.email.endsWith(`@${domain}`)).map((m) => m.to.email.split('@')[0]).sort();

describe.skipIf(!url)('email announcements (integration)', () => {
  beforeAll(async () => {
    const me = await as('admin').get('/api/me');
    await db.update(schema.users).set({ role: 'admin' }).where(eq(schema.users.id, me.body.id));
    for (const p of ['p1', 'p2']) await as(p).get('/api/me');
  });
  afterAll(() => pool.end());

  it('only admins send, players can opt out, a test goes only to the admin', async () => {
    expect((await as('p1').post('/api/admin/announcements', { subject: 'Hi all', message: 'Hello everyone!' })).status).toBe(403);
    expect((await as('admin').post('/api/admin/announcements', { subject: 'x', message: 'short' })).status).toBe(400);

    // p2 turns email off.
    expect((await as('p2').get('/api/me/email')).body).toMatchObject({ available: true, on: true });
    expect((await as('p2').put('/api/me/email', { on: false })).body.on).toBe(false);

    const test = await as('admin').post('/api/admin/announcements', { subject: 'Notifications are on', message: 'Turn on notifications on the site.', test: true });
    expect(test.body).toEqual({ sent: 1, failed: 0, overLimit: 0 });
    expect(mine()).toEqual([who('admin')]);
    sent.length = 0;

    const res = await as('admin').post('/api/admin/announcements', { subject: 'Notifications are on', message: 'Turn on notifications on the site.' });
    expect(res.status).toBe(200);
    expect(mine()).toEqual([who('admin'), who('p1')]);
    expect(sent[0].subject).toBe('Notifications are on');
    expect(sent[0].html).toContain('Turn on notifications on the site.');

    const [log] = await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.action, 'announcement.email'), eq(schema.auditLogs.reason, 'Notifications are on')));
    expect(log).toBeTruthy();
  });

  it('stops for the day at the limit', async () => {
    const me = await as('admin').get('/api/me');
    const small = new Announcer(db, async () => undefined, { siteUrl: 'https://s.example', dailyLimit: 1 });
    expect(await small.send({ subject: 'One', message: 'First message', onlyUserId: me.body.id })).toEqual({ sent: 1, failed: 0, overLimit: 0 });
    expect(await small.send({ subject: 'Two', message: 'Second message', onlyUserId: me.body.id })).toEqual({ sent: 0, failed: 0, overLimit: 1 });
    expect(small.remainingToday()).toBe(0);
  });
});
