import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';
import { Game } from '@ct/chess-engine';
import { createApp } from './app.ts';
import type { AuthAdapter } from './middleware/auth.ts';
import { FairPlayAnalyzer } from './modules/fairplay/analyzer.ts';
import type { Engine } from './modules/fairplay/engine.ts';
import { createTournament } from './modules/tournaments/tournaments.service.ts';

const url = process.env.DATABASE_URL;
const { db, pool } = url ? createDb(url) : ({} as ReturnType<typeof createDb>);
const run = Math.random().toString(36).slice(2, 8);

const fakeAuth: AuthAdapter = {
  middleware: (_req, _res, next) => next(),
  authId: (req) => req.header('x-test-auth') ?? null,
  verifyToken: async (t) => t,
  profile: async (id) => ({ email: `${id}@test.local`, username: id }),
};
const app = url ? createApp({ corsOrigins: [], db, auth: fakeAuth, checkDatabase: async () => true }) : null;
const who = (name: string) => `fp_${name}_${run}`;
const as = (name: string) => ({
  get: (p: string) => request(app!).get(p).set('x-test-auth', who(name)),
  post: (p: string, body?: object) => request(app!).post(p).set('x-test-auth', who(name)).send(body),
});

/** A deterministic legal game of `plies` half-moves that never ends early. */
function randomGame(plies: number, seed = 11) {
  let s = seed;
  const rng = () => ((s = (s * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
  for (let attempt = 0; attempt < 50; attempt++) {
    const g = new Game();
    const out: { uci: string; san: string; fen: string; before: string }[] = [];
    while (out.length < plies && !g.ending()) {
      const all: string[] = [];
      for (const [from, tos] of g.dests()) for (const to of tos) all.push(from + to);
      let uci = all[Math.floor(rng() * all.length)];
      if (g.isPromotion(uci.slice(0, 2) as never, uci.slice(2, 4) as never)) uci += 'q';
      const before = g.fen;
      const m = g.moveUci(uci);
      if (!m) break;
      out.push({ uci, san: m.san, fen: g.fen, before });
    }
    if (out.length === plies) return out;
  }
  throw new Error('could not build a game');
}

/**
 * A pretend engine: White's moves are always "best" with no loss; Black's
 * best move is never the one played and each Black move drops 10 cp
 * (White's edge grows by 10 cp a move).
 */
function fakeEngine(line: { uci: string; before: string }[]): Engine {
  const next = new Map(line.map((m) => [m.before, m.uci]));
  return {
    async evaluate(fen) {
      const [, turn, , , , n] = fen.split(' ');
      const edge = 10 * Number(n);
      return turn === 'w' ? { best: next.get(fen) ?? '0000', score: edge } : { best: '0000', score: -edge };
    },
    close() {},
  };
}

describe.skipIf(!url)('fair play (integration)', () => {
  let ids: Record<'admin' | 'cheat' | 'honest' | 'other', string>;
  let tournamentId: string;
  let leagueGame: string;
  let koPairing: string;
  let koScheduled: string;
  const line = randomGame(44);

  async function me(name: keyof typeof ids) {
    const res = await as(name).get('/api/me');
    expect(res.status).toBe(200);
    return res.body.id as string;
  }

  beforeAll(async () => {
    ids = { admin: await me('admin'), cheat: await me('cheat'), honest: await me('honest'), other: await me('other') };
    await db.update(schema.users).set({ role: 'admin' }).where(eq(schema.users.id, ids.admin));
    const start = Date.UTC(2032, 0, 1) + Math.floor(Math.random() * 5000) * 86400e3;
    const t = await createTournament(db, ids.admin, {
      name: `Fair play ${run}`, maxParticipants: 4,
      registrationClosesAt: new Date(start - 3600e3).toISOString(), startsAt: new Date(start).toISOString(),
    });
    tournamentId = t.id;
    await db.update(schema.tournaments).set({ status: 'knockout' }).where(eq(schema.tournaments.id, t.id));
    for (const p of [ids.cheat, ids.honest, ids.other]) {
      await db.insert(schema.registrations).values({ tournamentId, playerId: p });
      await db.insert(schema.standings).values({ tournamentId, playerId: p, points: 1 });
    }
    const tc = { white: 900, black: 900, increment: 0 };
    const [league] = await db.insert(schema.tournamentRounds).values({ tournamentId, type: 'league', roundNumber: 1 }).returning();
    const [lp] = await db.insert(schema.pairings).values({ roundId: league.id, boardNumber: 1, whitePlayerId: ids.cheat, blackPlayerId: ids.honest, status: 'completed' }).returning();
    const [g] = await db.insert(schema.games).values({
      pairingId: lp.id, kind: 'league', timeControl: tc, whitePlayerId: ids.cheat, blackPlayerId: ids.honest,
      status: 'completed', result: '1-0', termination: 'resignation', whiteMs: 1, blackMs: 1, endedAt: new Date(),
    }).returning();
    leagueGame = g.id;
    await db.insert(schema.moves).values(line.map((m, i) => ({ gameId: g.id, ply: i + 1, uci: m.uci, san: m.san, fenAfter: m.fen, whiteMs: 1, blackMs: 1 })));

    const [ko] = await db.insert(schema.tournamentRounds).values({ tournamentId, type: 'knockout', roundNumber: 1 }).returning();
    const [kp] = await db.insert(schema.pairings).values({ roundId: ko.id, boardNumber: 1, whitePlayerId: ids.other, blackPlayerId: ids.cheat }).returning();
    koPairing = kp.id;
    const [kg] = await db.insert(schema.games).values({
      pairingId: kp.id, kind: 'knockout', timeControl: tc, whitePlayerId: ids.other, blackPlayerId: ids.cheat, whiteMs: 900e3, blackMs: 900e3,
    }).returning();
    koScheduled = kg.id;
  });
  afterAll(() => pool.end());

  let reportId: string;

  it('flags engine-like play and leaves normal play alone', async () => {
    const analyzer = new FairPlayAnalyzer(db, { engine: () => fakeEngine(line), depth: 8 });
    await analyzer.enqueue(leagueGame);
    await analyzer.enqueue(leagueGame); // already analysed: no second row
    analyzer.stop();
    const [a] = await db.select().from(schema.gameAnalyses).where(eq(schema.gameAnalyses.gameId, leagueGame));
    expect(a.summary).toMatchObject({ white: { matchRate: 1, acpl: 0 }, black: { matchRate: 0, acpl: 10 } });
    const rs = await db.select().from(schema.fairPlayReports).where(eq(schema.fairPlayReports.gameId, leagueGame));
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ playerId: ids.cheat, riskLevel: 'high', status: 'open' });
    reportId = rs[0].id;
  });

  it('only admins see reports; players never see open investigations', async () => {
    expect((await as('cheat').get('/api/admin/fair-play/reports')).status).toBe(403);
    const list = await as('admin').get('/api/admin/fair-play/reports');
    expect(list.body.find((r: { id: string }) => r.id === reportId)).toMatchObject({ username: who('cheat'), tournamentId });
    const detail = await as('admin').get(`/api/admin/fair-play/reports/${reportId}`);
    expect(detail.body.game).toMatchObject({ white: who('cheat'), black: who('honest') });
    expect(detail.body.evidence.moves.length).toBeGreaterThan(10);
    expect((await as('cheat').get('/api/me/fair-play')).body).toEqual([]);
    // A decision needs a reason.
    expect((await as('admin').post(`/api/admin/fair-play/reports/${reportId}/uphold`, {})).status).toBe(400);
  });

  it('upholding disqualifies the player and gives their knockout match away', async () => {
    const res = await as('admin').post(`/api/admin/fair-play/reports/${reportId}/uphold`, { reason: 'engine match 100%' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const [reg] = await db.select().from(schema.registrations)
      .where(and(eq(schema.registrations.tournamentId, tournamentId), eq(schema.registrations.playerId, ids.cheat)));
    expect(reg.status).toBe('disqualified');
    const st = await db.select().from(schema.standings)
      .where(and(eq(schema.standings.tournamentId, tournamentId), eq(schema.standings.playerId, ids.cheat)));
    expect(st).toHaveLength(0);
    const [kg] = await db.select().from(schema.games).where(eq(schema.games.id, koScheduled));
    expect(kg).toMatchObject({ status: 'completed', result: '1-0', termination: 'admin_decision' });
    const [kp] = await db.select().from(schema.pairings).where(eq(schema.pairings.id, koPairing));
    expect(kp).toMatchObject({ winnerId: ids.other, status: 'completed' });
    // The finished league result stands.
    const [lg] = await db.select().from(schema.games).where(eq(schema.games.id, leagueGame));
    expect(lg.result).toBe('1-0');
    const logs = await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.adminId, ids.admin), eq(schema.auditLogs.action, 'fairplay.uphold')));
    expect(logs.length).toBeGreaterThan(0);
    // Can't decide twice.
    expect((await as('admin').post(`/api/admin/fair-play/reports/${reportId}/dismiss`, { reason: 'Changed my mind' })).status).toBe(409);
  });

  it('the player can appeal once; granting clears the record', async () => {
    const mine = await as('cheat').get('/api/me/fair-play');
    expect(mine.body).toHaveLength(1);
    expect(mine.body[0]).toMatchObject({ id: reportId, status: 'upheld', appeal: null });
    expect(mine.body[0].evidence).toBeUndefined();
    expect((await as('cheat').post(`/api/me/fair-play/${reportId}/appeal`, { statement: 'short' })).status).toBe(400);
    expect((await as('honest').post(`/api/me/fair-play/${reportId}/appeal`, { statement: 'I was not even in this game at all.' })).status).toBe(404);
    const ap = await as('cheat').post(`/api/me/fair-play/${reportId}/appeal`, { statement: 'I prepared this opening line at home for weeks.' });
    expect(ap.status, JSON.stringify(ap.body)).toBe(201);
    expect((await as('cheat').post(`/api/me/fair-play/${reportId}/appeal`, { statement: 'Again, I prepared this opening line.' })).status).toBe(409);

    const appeals = await as('admin').get('/api/admin/fair-play/appeals');
    expect(appeals.body.find((a: { id: string }) => a.id === ap.body.id)).toMatchObject({ username: who('cheat'), decision: null });
    const d = await as('admin').post(`/api/admin/fair-play/appeals/${ap.body.id}/decide`, { grant: true, reason: 'Opening prep confirmed' });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    const [r] = await db.select().from(schema.fairPlayReports).where(eq(schema.fairPlayReports.id, reportId));
    expect(r.status).toBe('dismissed');
    const after = await as('cheat').get('/api/me/fair-play');
    expect(after.body[0]).toMatchObject({ status: 'dismissed' });
    expect(after.body[0].appeal.decision).toMatch(/^granted/);
  });

  it('dismissing a report changes nothing else', async () => {
    const [r] = await db.insert(schema.fairPlayReports).values({ gameId: leagueGame, playerId: ids.honest, riskLevel: 'medium', evidence: {} }).returning();
    const res = await as('admin').post(`/api/admin/fair-play/reports/${r.id}/dismiss`, { reason: 'Normal play' });
    expect(res.status).toBe(200);
    const [reg] = await db.select().from(schema.registrations)
      .where(and(eq(schema.registrations.tournamentId, tournamentId), eq(schema.registrations.playerId, ids.honest)));
    expect(reg.status).toBe('registered');
    // Dismissed without an appeal: the player is never told.
    expect((await as('honest').get('/api/me/fair-play')).body).toEqual([]);
  });
});
