import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';
import { createApp } from './app.ts';
import type { AuthAdapter } from './middleware/auth.ts';

const url = process.env.DATABASE_URL;
const { db, pool } = url ? createDb(url) : ({} as ReturnType<typeof createDb>);
const run = Math.random().toString(36).slice(2, 8);

const fakeAuth: AuthAdapter = {
  middleware: (_req, _res, next) => next(),
  authId: (req) => req.header('x-test-auth') ?? null,
  verifyToken: async (t) => t,
  profile: async (id) => ({ email: `${id}@test.local`, username: null }),
};
const app = url ? createApp({ corsOrigins: [], db, auth: fakeAuth, checkDatabase: async () => true }) : null;
const who = (name: string) => `t_${name}_${run}`;
const as = (name: string) => ({
  get: (p: string) => request(app!).get(p).set('x-test-auth', who(name)),
  post: (p: string, body?: object) => request(app!).post(p).set('x-test-auth', who(name)).send(body),
  patch: (p: string, body?: object) => request(app!).patch(p).set('x-test-auth', who(name)).send(body),
  del: (p: string) => request(app!).delete(p).set('x-test-auth', who(name)),
});

const HOUR = 3600e3;
// Far in the future so runs don't collide with each other's reservations.
const base = Date.UTC(2030, 0, 1) + Math.floor(Math.random() * 5000) * 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
const reason = { reason: 'integration test' };

async function newTournament(startMs: number, max = 4, name = 'Test Open') {
  const res = await as('admin').post('/api/admin/tournaments', {
    name: `${name} ${run}`, maxParticipants: max, registrationClosesAt: iso(startMs - HOUR), startsAt: iso(startMs),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

describe.skipIf(!url)('tournament management (integration)', () => {
  beforeAll(async () => {
    const me = await as('admin').get('/api/me');
    await db.update(schema.users).set({ role: 'admin' }).where(eq(schema.users.id, me.body.id));
  });
  afterAll(() => pool.end());

  it('only admins create tournaments', async () => {
    const res = await as('p1').post('/api/admin/tournaments', { name: 'Nope', maxParticipants: 4, registrationClosesAt: iso(base), startsAt: iso(base + HOUR) });
    expect(res.status).toBe(403);
  });

  it('runs the lifecycle: draft, open, register, close', async () => {
    const id = await newTournament(base);
    // Drafts are hidden from players and closed to registration.
    expect((await as('p1').get(`/api/tournaments/${id}`)).status).toBe(404);
    expect((await as('p1').post(`/api/tournaments/${id}/registration`)).body.error).toBe('invalid_status');

    const draft = await as('admin').get(`/api/tournaments/${id}`);
    expect(draft.body.schedule.length).toBeGreaterThan(0); // provisional plan

    expect((await as('admin').post(`/api/admin/tournaments/${id}/open`, reason)).body.status).toBe('registration_open');
    expect((await as('admin').patch(`/api/admin/tournaments/${id}`, { maxParticipants: 8, ...reason })).status).toBe(409);
    expect((await as('admin').patch(`/api/admin/tournaments/${id}`, { name: `Renamed ${run}`, ...reason })).status).toBe(200);

    for (const p of ['p1', 'p2', 'p3']) expect((await as(p).post(`/api/tournaments/${id}/registration`)).status).toBe(201);
    expect((await as('p1').post(`/api/tournaments/${id}/registration`)).body.error).toBe('already_registered');
    // Players learn only that they're in: who else entered, and how many, is for admins.
    const detail = await as('p1').get(`/api/tournaments/${id}`);
    expect(detail.body).toMatchObject({ registered: null, full: false, isRegistered: true, players: [] });
    const listed = (await as('p1').get('/api/tournaments')).body.find((t: { id: string }) => t.id === id);
    expect(listed).toMatchObject({ registered: null, full: false, isRegistered: true });
    const anon = await request(app!).get(`/api/tournaments/${id}`);
    expect(anon.body).toMatchObject({ registered: null, players: [] });
    const adminView = await as('admin').get(`/api/tournaments/${id}`);
    expect(adminView.body.registered).toBe(3);
    expect(adminView.body.players.map((p: { username: string }) => p.username)).toHaveLength(3);
    const adminList = (await as('admin').get('/api/admin/tournaments')).body.find((t: { id: string }) => t.id === id);
    expect(adminList.registered).toBe(3);

    // Three participants: registration closes but the tournament can't begin (spec §9).
    const closed = await as('admin').post(`/api/admin/tournaments/${id}/close`, reason);
    expect(closed.body).toMatchObject({ participants: 3, canStart: false });
    expect((await as('p4').post(`/api/tournaments/${id}/registration`)).body.error).toBe('invalid_status');

    const logs = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.reason, 'integration test'));
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(['tournament.open_registration', 'tournament.update', 'tournament.close_registration']));
  });

  it('enforces the participant limit and lets players withdraw and rejoin', async () => {
    const id = await newTournament(base + 20 * HOUR);
    await as('admin').post(`/api/admin/tournaments/${id}/open`, reason);
    for (const p of ['a1', 'a2', 'a3', 'a4']) expect((await as(p).post(`/api/tournaments/${id}/registration`)).status).toBe(201);
    expect((await as('a5').post(`/api/tournaments/${id}/registration`)).body.error).toBe('full');
    expect((await as('a4').del(`/api/tournaments/${id}/registration`)).status).toBe(200);
    expect((await as('a5').post(`/api/tournaments/${id}/registration`)).status).toBe(201);
    expect((await as('a4').post(`/api/tournaments/${id}/registration`)).body.error).toBe('full');
  });

  it('rejects overlapping tournaments and accepts ones with a 10 minute buffer (spec §4B)', async () => {
    const start = base + 40 * HOUR;
    const a = await newTournament(start, 4, 'A');
    await as('admin').post(`/api/admin/tournaments/${a}/open`, reason);
    expect((await as('c1').post(`/api/tournaments/${a}/registration`)).status).toBe(201);
    const lastEnd = Math.max(...(await as('c1').get(`/api/tournaments/${a}`)).body.schedule.map((s: { endsAt: string }) => Date.parse(s.endsAt)));

    const overlapping = await newTournament(start + 20 * 60e3, 4, 'B');
    await as('admin').post(`/api/admin/tournaments/${overlapping}/open`, reason);
    const rejected = await as('c1').post(`/api/tournaments/${overlapping}/registration`);
    expect(rejected.status).toBe(409);
    expect(rejected.body.error).toBe('schedule_conflict');
    expect(rejected.body.details.conflicts[0].tournament).toContain('A ');

    const tooClose = await newTournament(lastEnd + 5 * 60e3, 4, 'C');
    await as('admin').post(`/api/admin/tournaments/${tooClose}/open`, reason);
    expect((await as('c1').post(`/api/tournaments/${tooClose}/registration`)).body.error).toBe('schedule_conflict');

    const later = await newTournament(lastEnd + 10 * 60e3, 4, 'D');
    await as('admin').post(`/api/admin/tournaments/${later}/open`, reason);
    expect((await as('c1').post(`/api/tournaments/${later}/registration`)).status).toBe(201);

    // B also runs into D. Withdrawing from A and D frees the time for B.
    expect((await as('c1').post(`/api/tournaments/${overlapping}/registration`)).body.error).toBe('schedule_conflict');
    await as('c1').del(`/api/tournaments/${a}/registration`);
    expect((await as('c1').post(`/api/tournaments/${overlapping}/registration`)).body.details.conflicts[0].tournament).toContain('D ');
    await as('c1').del(`/api/tournaments/${later}/registration`);
    expect((await as('c1').post(`/api/tournaments/${overlapping}/registration`)).status).toBe(201);
  });

  it('keeps knockout sessions provisional and trims surplus rounds at close', async () => {
    const id = await newTournament(base + 80 * HOUR, 20);
    await as('admin').post(`/api/admin/tournaments/${id}/open`, reason);
    // Max 20: 4 league rounds and 3 knockout rounds (8 qualifiers) are reserved.
    const before = (await as('admin').get(`/api/tournaments/${id}`)).body.schedule;
    expect(before.filter((s: { type: string }) => s.type === 'league')).toHaveLength(4);
    expect(new Set(before.filter((s: { type: string }) => s.type === 'knockout').map((s: { round: number }) => s.round)).size).toBe(3);

    const names = Array.from({ length: 5 }, (_, i) => `k${i}`);
    for (const p of names) expect((await as(p).post(`/api/tournaments/${id}/registration`)).status).toBe(201);
    const me = await as('k0').get('/api/me');
    const held = await db.select().from(schema.reservations)
      .where(and(eq(schema.reservations.tournamentId, id), eq(schema.reservations.playerId, me.body.id)));
    expect(held.filter((r) => r.status === 'confirmed')).toHaveLength(4);
    expect(held.filter((r) => r.status === 'provisional')).toHaveLength(3 * 4);

    // Five players: 2 league rounds and 4 qualifiers (2 knockout rounds). Times don't move.
    const closed = await as('admin').post(`/api/admin/tournaments/${id}/close`, reason);
    expect(closed.body).toMatchObject({ participants: 5, canStart: true });
    const after = (await as('admin').get(`/api/tournaments/${id}`)).body.schedule;
    expect(after.filter((s: { type: string }) => s.type === 'league')).toHaveLength(2);
    const ko = after.filter((s: { type: string }) => s.type === 'knockout');
    expect([...new Set(ko.map((s: { round: number }) => s.round))]).toEqual([1, 2]);
    const finalBefore = before.filter((s: { type: string; round: number }) => s.type === 'knockout' && s.round === 3);
    expect(ko.filter((s: { round: number }) => s.round === 2).map((s: { startsAt: string }) => s.startsAt))
      .toEqual(finalBefore.map((s: { startsAt: string }) => s.startsAt));
    const heldAfter = await db.select().from(schema.reservations)
      .where(and(eq(schema.reservations.tournamentId, id), eq(schema.reservations.playerId, me.body.id)));
    expect(heldAfter).toHaveLength(2 + 2 * 4);
  });

  it('cancelling releases reservations', async () => {
    const id = await newTournament(base + 120 * HOUR);
    await as('admin').post(`/api/admin/tournaments/${id}/open`, reason);
    await as('z1').post(`/api/tournaments/${id}/registration`);
    expect((await as('admin').post(`/api/admin/tournaments/${id}/cancel`, { reason: 'x'.repeat(501) })).status).toBe(400);
    expect((await as('admin').post(`/api/admin/tournaments/${id}/cancel`, reason)).body.status).toBe('cancelled');
    const held = await db.select().from(schema.reservations).where(eq(schema.reservations.tournamentId, id));
    expect(held.every((r) => r.status === 'released')).toBe(true);
  });

  it('never overfills under parallel registrations', async () => {
    const id = await newTournament(base + 160 * HOUR);
    await as('admin').post(`/api/admin/tournaments/${id}/open`, reason);
    const names = Array.from({ length: 10 }, (_, i) => `race${i}`);
    for (const n of names) await as(n).get('/api/me'); // create users up front
    const results = await Promise.all(names.map((n) => as(n).post(`/api/tournaments/${id}/registration`)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(4);
    expect(results.filter((r) => r.body.error === 'full')).toHaveLength(6);
  });

  it('validates input', async () => {
    const bad = await as('admin').post('/api/admin/tournaments', { name: 'X', maxParticipants: 2, registrationClosesAt: 'soon', startsAt: iso(base) });
    expect(bad.status).toBe(400);
    expect((await as('p1').get('/api/tournaments/not-a-uuid')).status).toBe(404);
  });
  it('sets the time control per tournament; sessions and Armageddon follow it', async () => {
    const res = await as('admin').post('/api/admin/tournaments', {
      name: `Blitz ${run}`, maxParticipants: 8, registrationClosesAt: iso(base + 400 * HOUR), startsAt: iso(base + 401 * HOUR),
      timeControl: { minutes: 3, increment: 2 },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.settings).toMatchObject({
      timeControl: { white: 180, black: 180, increment: 2 }, sessionMinutes: 10, armageddon: { white: 180, black: 144, increment: 0 }, tiebreakReserveMinutes: 15,
    });
    const id = res.body.id as string;
    const list = await as('admin').get('/api/admin/tournaments');
    expect(list.body.find((t: { id: string }) => t.id === id).timeControl).toEqual({ white: 180, black: 180, increment: 2 });
    // Sessions are 10 minutes apart once registration opens.
    await as('admin').post(`/api/admin/tournaments/${id}/open`, reason);
    const detail = await as('admin').get(`/api/tournaments/${id}`);
    expect(detail.body.timeControl).toEqual({ white: 180, black: 180, increment: 2 });
    const [a, b] = detail.body.schedule;
    // A 10-minute slot (3+2) plus the 1-minute gap between rounds.
    expect(Date.parse(b.startsAt) - Date.parse(a.startsAt)).toBe(11 * 60_000);
    // Fixed once registration is open.
    const patch = await as('admin').patch(`/api/admin/tournaments/${id}`, { timeControl: { minutes: 10, increment: 0 }, reason: 'change' });
    expect(patch.status).toBe(409);
    // Bad values are refused.
    const bad = await as('admin').post('/api/admin/tournaments', {
      name: `Bad ${run}`, maxParticipants: 8, registrationClosesAt: iso(base + 500 * HOUR), startsAt: iso(base + 501 * HOUR), timeControl: { minutes: 0, increment: 0 },
    });
    expect(bad.status).toBe(400);
  });
  it('lets admins delete a tournament, but not a running one', async () => {
    const id = await newTournament(base + 600 * HOUR, 4, 'Doomed');
    await as('admin').post(`/api/admin/tournaments/${id}/open`, reason);
    await as('p1').post(`/api/tournaments/${id}/register`);
    expect((await as('p1').del(`/api/admin/tournaments/${id}`)).status).toBe(403);
    expect((await request(app!).delete(`/api/admin/tournaments/${id}`).set('x-test-auth', who('admin')).send({ unexpected: true })).status).toBe(400);
    const res = await request(app!).delete(`/api/admin/tournaments/${id}`).set('x-test-auth', who('admin')).send({});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await as('admin').get(`/api/tournaments/${id}`)).status).toBe(404);
    const logs = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.action, 'tournament.delete'));
    expect(logs.some((l) => (l.details as { tournamentId: string }).tournamentId === id)).toBe(true);

    const running = await newTournament(base + 700 * HOUR, 4, 'Running');
    await db.update(schema.tournaments).set({ status: 'league' }).where(eq(schema.tournaments.id, running));
    expect((await request(app!).delete(`/api/admin/tournaments/${running}`).set('x-test-auth', who('admin')).send(reason)).status).toBe(409);
  });
  it('serves public player stats', async () => {
    const me = await as('p1').get('/api/me');
    const res = await request(app!).get(`/api/players/${me.body.username}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ username: me.body.username, games: 0, total: { wins: 0, draws: 0, losses: 0 } });
    expect(res.body.email).toBeUndefined();
    expect(Array.isArray(res.body.tournaments)).toBe(true);
    expect((await request(app!).get('/api/players/nobody_here_xyz')).status).toBe(404);
  });
  it('shows head to head between the signed-in player and another', async () => {
    const a = (await as('h2h_a').get('/api/me')).body;
    const b = (await as('h2h_b').get('/api/me')).body;
    const tc = { white: 600, black: 600, increment: 0 };
    const game = (white: string, black: string, result: '1-0' | '0-1' | '1/2-1/2') => ({
      kind: 'friendly' as const, timeControl: tc, whitePlayerId: white, blackPlayerId: black,
      status: 'completed' as const, result, termination: 'resignation' as const, whiteMs: 1, blackMs: 1, endedAt: new Date(),
    });
    await db.insert(schema.games).values([game(a.id, b.id, '1-0'), game(b.id, a.id, '1-0'), game(b.id, a.id, '1/2-1/2')]);
    const res = await as('h2h_a').get(`/api/players/${b.username}/h2h`);
    expect(res.status).toBe(200);
    expect(res.body.total).toEqual({ wins: 1, draws: 1, losses: 1 });
    expect(res.body.games).toHaveLength(3);
    expect(res.body.games.every((g: { opponent: string }) => g.opponent === b.username)).toBe(true);
    // From the other side, the same games read the other way round.
    expect((await as('h2h_b').get(`/api/players/${a.username}/h2h`)).body.total).toEqual({ wins: 1, draws: 1, losses: 1 });
    expect((await request(app!).get(`/api/players/${b.username}/h2h`)).status).toBe(401);
  });
});
