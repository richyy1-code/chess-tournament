import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';
import { createApp } from './app.ts';
import type { AuthAdapter, IdentityProfile } from './middleware/auth.ts';

// Real database, fake identity provider: the X-Test-Auth header is the Clerk user id.
const url = process.env.DATABASE_URL;
const { db, pool } = url ? createDb(url) : ({} as ReturnType<typeof createDb>);
const run = Math.random().toString(36).slice(2, 8);
const identities = new Map<string, IdentityProfile>();

const fakeAuth: AuthAdapter = {
  middleware: (_req, _res, next) => next(),
  authId: (req) => req.header('x-test-auth') ?? null,
  verifyToken: async (t) => t,
  profile: async (id) => {
    const p = identities.get(id);
    if (!p) throw new Error('unknown identity');
    return p;
  },
};

function identity(name: string, username: string | null = null) {
  const id = `user_${name}_${run}`;
  identities.set(id, { email: `${name}_${run}@test.local`, username });
  return id;
}

const app = url ? createApp({ corsOrigins: [], db, auth: fakeAuth, checkDatabase: async () => true }) : null;
const as = (id: string) => ({ get: (p: string) => request(app!).get(p).set('x-test-auth', id), patch: (p: string) => request(app!).patch(p).set('x-test-auth', id) });

describe.skipIf(!url)('auth and users (integration)', () => {
  afterAll(() => pool.end());

  it('requires sign-in', async () => {
    expect((await request(app!).get('/api/me')).status).toBe(401);
  });

  it('creates a player profile on first sign-in', async () => {
    const id = identity('alice');
    const res = await as(id).get('/api/me');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ email: `alice_${run}@test.local`, role: 'player', rating: 1500, timeZone: 'UTC' });
    expect(res.body.username).toMatch(/^alice_/);
    // Second request reuses the same row.
    expect((await as(id).get('/api/me')).body.id).toBe(res.body.id);
  });

  it('handles parallel first requests for a new user', async () => {
    const id = identity('parallel');
    const res = await Promise.all([1, 2, 3, 4].map(() => as(id).get('/api/me')));
    expect(res.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(new Set(res.map((r) => r.body.id)).size).toBe(1);
  });

  it('keeps usernames unique', async () => {
    const a = await as(identity('dup1', `taken${run}`)).get('/api/me');
    const b = await as(identity('dup2', `taken${run}`)).get('/api/me');
    expect(a.body.username).toBe(`taken${run}`);
    expect(b.body.username).toBe(`taken${run}_2`);
    const clash = await as(identity('dup3')).patch('/api/me/profile').send({ username: `taken${run}` });
    expect(clash.status).toBe(409);
  });

  it('updates the profile and validates input', async () => {
    const id = identity('bob');
    const ok = await as(id).patch('/api/me/profile').send({ bio: 'Hi', timeZone: 'America/New_York' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ bio: 'Hi', timeZone: 'America/New_York' });
    expect((await as(id).patch('/api/me/profile').send({ timeZone: 'Mars/Base' })).status).toBe(400);
    expect((await as(id).patch('/api/me/profile').send({ avatarUrl: 'javascript:alert(1)' })).status).toBe(400);
  });

  it('never lets a player grant themselves admin', async () => {
    const id = identity('mallory');
    const res = await as(id).patch('/api/me/profile').send({ role: 'admin' });
    expect(res.status).toBe(400);
    expect((await as(id).get('/api/me')).body.role).toBe('player');
    expect((await as(id).get('/api/admin/whoami')).status).toBe(403);
  });

  it('promotes ADMIN_EMAILS on sign-in, with an audit entry', async () => {
    const id = identity('boot');
    const email = `boot_${run}@test.local`;
    const bootApp = createApp({ corsOrigins: [], db, auth: fakeAuth, checkDatabase: async () => true, admins: [email] });
    const me = await request(bootApp).get('/api/me').set('x-test-auth', id);
    expect(me.body.role).toBe('admin');
    expect((await request(bootApp).get('/api/admin/whoami').set('x-test-auth', id)).status).toBe(200);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
    const logs = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.adminId, u.id));
    expect(logs.map((l) => l.action)).toEqual(['admin.grant']);
    // Other users are untouched.
    const other = identity('notboot');
    expect((await request(bootApp).get('/api/me').set('x-test-auth', other)).body.role).toBe('player');
  });

  it('allows admin routes for admins set in the database', async () => {
    const id = identity('carol');
    const me = await as(id).get('/api/me');
    await db.update(schema.users).set({ role: 'admin' }).where(eq(schema.users.id, me.body.id));
    const res = await as(id).get('/api/admin/whoami');
    expect(res.status).toBe(200);
    expect(res.body.role).toBe('admin');
  });

  it('links a pre-provisioned account by email on first sign-in', async () => {
    const email = `founder_${run}@test.local`;
    const [pre] = await db.insert(schema.users).values({ email, username: `founder_${run}`, role: 'admin' }).returning();
    const id = `user_founder_${run}`;
    identities.set(id, { email: email.toUpperCase(), username: null });
    const res = await as(id).get('/api/admin/whoami');
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(pre.id);
  });
});
