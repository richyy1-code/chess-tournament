import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';
import type { GameReview } from '@ct/shared-types';
import { createApp } from './app.ts';
import type { AuthAdapter } from './middleware/auth.ts';
import { GameHub } from './modules/games/hub.ts';
import { createGame } from './modules/games/games.repo.ts';
import { GameReviewer } from './modules/review/reviewer.ts';
import type { Engine } from './modules/fairplay/engine.ts';

const url = process.env.DATABASE_URL;
const { db, pool } = url ? createDb(url) : ({} as ReturnType<typeof createDb>);
const run = Math.random().toString(36).slice(2, 8);

const fakeAuth: AuthAdapter = {
  middleware: (_req, _res, next) => next(),
  authId: (req) => req.header('x-test-auth') ?? null,
  verifyToken: async (t) => t,
  profile: async (id) => ({ email: `${id}@test.local`, username: id }),
};
// Scholar's mate. The engine thinks 3... Nf6 is a blunder and Qxf7# is best.
const LINE = ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'];
let calls = 0;
const engine: Engine = {
  async evaluate(fen) {
    calls++;
    if (fen.startsWith('r1bqkb1r/pppp1ppp/2n2n2/4p2Q')) return { best: 'h5f7', score: 9990 };
    return { best: fen.split(' ')[1] === 'w' ? 'e2e4' : 'g7g6', score: 20 };
  },
  close() {},
};

describe.skipIf(!url)('game review (integration)', () => {
  const hub = url ? new GameHub(db, { publish: () => {} }) : null!;
  const reviewer = url ? new GameReviewer(db, { engine: () => engine, depth: 6 }) : null!;
  const app = url ? createApp({ corsOrigins: [], db, auth: fakeAuth, hub, reviewer, checkDatabase: async () => true }) : null;
  const who = (n: string) => `rv_${n}_${run}`;
  const as = (n: string) => ({
    get: (p: string) => request(app!).get(p).set('x-test-auth', who(n)),
    post: (p: string, b?: object) => request(app!).post(p).set('x-test-auth', who(n)).send(b),
    put: (p: string, b?: object) => request(app!).put(p).set('x-test-auth', who(n)).send(b),
  });
  let gameId: string;
  let ids: Record<string, string>;

  beforeAll(async () => {
    ids = {};
    for (const n of ['white', 'black', 'other']) ids[n] = (await as(n).get('/api/me')).body.id;
    gameId = (await createGame(db, { whitePlayerId: ids.white, blackPlayerId: ids.black, kind: 'friendly', timeControl: { white: 900, black: 900, increment: 0 } })).id;
    await hub.start(gameId);
    for (const [i, m] of LINE.entries()) await hub.move(gameId, i % 2 ? ids.black : ids.white, i, m);
  });
  afterAll(async () => {
    hub.close();
    reviewer.stop();
    await pool.end();
  });

  it('only the players (and admins) can review', async () => {
    expect((await request(app!).get(`/api/games/${gameId}/review`)).status).toBe(401);
    expect((await as('other').get(`/api/games/${gameId}/review`)).status).toBe(403);
    const r = await as('white').get(`/api/games/${gameId}/review`);
    expect(r.body).toMatchObject({ status: 'none', total: 8, moves: null });
  });

  it('analyses on request and labels best moves and blunders', async () => {
    const start = await as('black').post(`/api/games/${gameId}/review`);
    expect(start.status).toBe(202);
    await reviewer.idle();
    // Asking again doesn't analyse twice.
    const before = calls;
    await as('white').post(`/api/games/${gameId}/review`);
    await reviewer.idle();
    expect(calls).toBe(before);

    const r = (await as('white').get(`/api/games/${gameId}/review`)).body as GameReview;
    expect(r.status).toBe('ready');
    expect(r.moves).toHaveLength(7);
    // Known opening theory is labelled "book" until the game leaves it.
    expect(r.moves!.slice(0, 5).map((m) => m.kind)).toEqual(['book', 'book', 'book', 'book', 'book']);
    expect(r.opening).toEqual({ eco: 'C23', name: "Bishop's Opening" });
    expect(r.moves![5]).toMatchObject({ san: 'Nf6', kind: 'blunder', bestSan: 'g6' });
    expect(r.moves![6]).toMatchObject({ san: 'Qxf7#', kind: 'best', bestSan: 'Qxf7#' });
    expect(r.sides!.black.blunders).toBe(1);
  });

  it('keeps private notes per move', async () => {
    expect((await as('white').put(`/api/games/${gameId}/notes/5`, { text: '  Bc4 aims at f7.  ' })).status).toBe(204);
    expect((await as('white').put(`/api/games/${gameId}/notes/0`, { text: 'Fast win.' })).status).toBe(204);
    expect((await as('white').put(`/api/games/${gameId}/notes/99`, { text: 'nope' })).status).toBe(400);
    expect((await as('other').put(`/api/games/${gameId}/notes/1`, { text: 'hi' })).status).toBe(403);
    expect((await as('white').get(`/api/games/${gameId}/review`)).body.notes).toEqual({ 0: 'Fast win.', 5: 'Bc4 aims at f7.' });
    // The opponent doesn't see them.
    expect((await as('black').get(`/api/games/${gameId}/review`)).body.notes).toEqual({});
    // An empty note deletes it.
    await as('white').put(`/api/games/${gameId}/notes/5`, { text: '' });
    expect((await as('white').get(`/api/games/${gameId}/review`)).body.notes).toEqual({ 0: 'Fast win.' });
  });

  it('refuses games still being played', async () => {
    const id = (await createGame(db, { whitePlayerId: ids.white, blackPlayerId: ids.black, kind: 'friendly', timeControl: { white: 900, black: 900, increment: 0 } })).id;
    await hub.start(id);
    expect((await as('white').post(`/api/games/${id}/review`)).status).toBe(409);
    const [g] = await db.select().from(schema.games).where(eq(schema.games.id, id));
    expect(g.status).toBe('in_progress');
  });
});
