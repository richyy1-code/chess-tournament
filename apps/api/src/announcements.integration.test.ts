import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';
import { createApp } from './app.ts';
import { Announcer, formatWhen, type OutgoingEmail } from './modules/notifications/email.ts';
import { Notifier } from './modules/notifications/notifier.ts';
import { createTournament } from './modules/tournaments/tournaments.service.ts';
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

  it('emails registered players once, an hour before their tournament starts, in their time zone', async () => {
    const ids = await Promise.all(['admin', 'p1', 'p2'].map(async (n) => (await as(n).get('/api/me')).body.id as string));
    const [adminId, p1, p2] = ids;
    await db.insert(schema.playerProfiles).values({ userId: p1, timeZone: 'America/New_York' }).onConflictDoUpdate({ target: schema.playerProfiles.userId, set: { timeZone: 'America/New_York' } });
    const now = Date.UTC(2031, 5, 1, 12, 0) + Math.floor(Math.random() * 1000) * 86_400_000;
    const t = await createTournament(db, adminId, {
      name: `Evening Open ${run}`, maxParticipants: 4,
      registrationClosesAt: new Date(now - 10 * 60_000).toISOString(), startsAt: new Date(now + 3 * 3600_000).toISOString(),
    });
    await db.update(schema.tournaments).set({ status: 'registration_closed' }).where(eq(schema.tournaments.id, t.id));
    for (const p of [p1, p2]) await db.insert(schema.registrations).values({ tournamentId: t.id, playerId: p });

    let clock = now;
    const got: OutgoingEmail[] = [];
    const reminder = new Announcer(db, async (m) => void got.push(m), { siteUrl: 'https://site.example/app', now: () => clock });
    const pending: Promise<unknown>[] = [];
    const notifier = new Notifier(db, { now: () => clock, push: (u, n, key) => key === `t:${t.id}:soon` && pending.push(reminder.tournamentReminder(u, n, t.id)) });

    await notifier.scan(); // three hours out: nothing yet
    expect(pending).toHaveLength(0);
    clock = now + 2 * 3600_000 + 5 * 60_000; // 55 minutes before
    await notifier.scan();
    await notifier.scan();
    await Promise.all(pending);
    // p2 turned email off in the first test; p1 gets exactly one.
    expect(got.map((m) => m.to.email.split('@')[0])).toEqual([who('p1')]);
    expect(got[0].subject).toBe(`Evening Open ${run} starts in an hour`);
    expect(got[0].text).toContain(formatWhen(new Date(now + 3 * 3600_000).toISOString(), 'America/New_York'));
    expect(got[0].text).toContain('(America/New York)');
    expect(got[0].text).toContain(`https://site.example/app/tournaments/${t.id}`);
  });

  it('welcomes a new player once by email, with how to turn on notifications', async () => {
    const id = (await as('newbie').get('/api/me')).body.id as string;
    // Other test files scan the same database at the same time and may write the welcome
    // row first, so check the row itself rather than which scan sent it.
    const notifier = new Notifier(db);
    await notifier.scan();
    await notifier.scan();
    const rows = await db.select().from(schema.notifications)
      .where(and(eq(schema.notifications.userId, id), eq(schema.notifications.key, 'welcome')));
    expect(rows).toHaveLength(1);
    const got: OutgoingEmail[] = [];
    const welcomer = new Announcer(db, async (m) => void got.push(m), { siteUrl: 'https://site.example/app' });
    await welcomer.welcome(id);
    expect(got).toHaveLength(1);
    expect(got[0].to.email).toBe(`${who('newbie')}@${domain}`);
    expect(got[0].subject).toContain('turn on game notifications');
    expect(got[0].text).toContain('Add to Home Screen');
    expect(got[0].text).toContain('Turn on notifications');
  });
});
