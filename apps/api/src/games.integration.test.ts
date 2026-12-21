import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';
import type { GameView } from '@ct/shared-types';
import { GameHub, GameError } from './modules/games/hub.ts';
import { createGame, liveGames } from './modules/games/games.repo.ts';
import { createTournament } from './modules/tournaments/tournaments.service.ts';
import { createSocketServer, roomFor, type IO } from './sockets/index.ts';
import { GameChat } from './modules/chat/chat.service.ts';
import { ensureUser } from './modules/users/users.service.ts';
import type { AuthAdapter } from './middleware/auth.ts';

const url = process.env.DATABASE_URL;
const { db, pool } = url ? createDb(url) : ({} as ReturnType<typeof createDb>);
const run = Math.random().toString(36).slice(2, 8);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function user(name: string) {
  return ensureUser(db, `g_${name}_${run}`, async () => ({ email: `g_${name}_${run}@test.local`, username: `g_${name}_${run}` }));
}

describe.skipIf(!url)('game server (integration)', () => {
  let white: Awaited<ReturnType<typeof user>>;
  let black: Awaited<ReturnType<typeof user>>;
  let stranger: Awaited<ReturnType<typeof user>>;
  const published: GameView[] = [];
  const hubs: GameHub[] = [];
  /** `null` uses the real window, which follows the time control. */
  const mkHub = (reconnectMs: number | null = 60_000, now?: () => number) => {
    const h = new GameHub(db, { publish: (v) => published.push(v) }, { reconnectMs: reconnectMs ?? undefined, now });
    hubs.push(h);
    return h;
  };
  const newGame = async (seconds = 900) =>
    (await createGame(db, { whitePlayerId: white.id, blackPlayerId: black.id, kind: 'friendly', timeControl: { white: seconds, black: seconds, increment: 0 } })).id;

  beforeAll(async () => {
    white = await user('white');
    black = await user('black');
    stranger = await user('stranger');
  });
  afterAll(async () => {
    hubs.forEach((h) => h.close());
    await pool.end();
  });

  it('plays a game to checkmate, with PGN and timestamps saved', async () => {
    const hub = mkHub();
    const id = await newGame();
    await hub.join(id, white.id, false);
    await hub.join(id, black.id, false);
    await hub.start(id);
    const seq: [string, string][] = [[white.id, 'f2f3'], [black.id, 'e7e5'], [white.id, 'g2g4'], [black.id, 'd8h4']];
    let v!: GameView;
    for (const [i, [who, uci]] of seq.entries()) v = await hub.move(id, who, i, uci);
    expect(v).toMatchObject({ status: 'completed', result: '0-1', termination: 'checkmate', san: ['f3', 'e5', 'g4', 'Qh4#'] });
    const [row] = await db.select().from(schema.games).where(eq(schema.games.id, id));
    expect(row.pgn).toContain('1. f3 e5 2. g4 Qh4#');
    expect(row.finalFen).toBe(v.fen);
    const ms = await db.select().from(schema.moves).where(eq(schema.moves.gameId, id));
    expect(ms).toHaveLength(4);
    expect(ms.every((m) => m.playedAt instanceof Date)).toBe(true);
    // The board is read-only afterwards.
    await expect(hub.move(id, white.id, 4, 'a2a3')).rejects.toMatchObject({ code: 'not_in_progress' });
  });

  it('rejects illegal, out-of-turn, stale and duplicate moves (spec §9)', async () => {
    const hub = mkHub();
    const id = await newGame();
    await hub.start(id);
    await expect(hub.move(id, white.id, 0, 'e2e5')).rejects.toMatchObject({ code: 'illegal' });
    await expect(hub.move(id, black.id, 0, 'e7e5')).rejects.toMatchObject({ code: 'not_your_turn' });
    await expect(hub.move(id, stranger.id, 0, 'e2e4')).rejects.toMatchObject({ code: 'forbidden' });
    const v1 = await hub.move(id, white.id, 0, 'e2e4');
    // Exact resubmission (e.g. a retry after a dropped ack) is harmless...
    const again = await hub.move(id, white.id, 0, 'e2e4');
    expect(again.moves).toEqual(v1.moves);
    // ...but a different move for an old position is refused.
    await expect(hub.move(id, white.id, 0, 'd2d4')).rejects.toMatchObject({ code: 'stale' });
    const ms = await db.select().from(schema.moves).where(eq(schema.moves.gameId, id));
    expect(ms).toHaveLength(1);
  });

  it('charges thinking time and never trusts the client clock', async () => {
    const hub = mkHub();
    const id = await newGame();
    const started = await hub.start(id);
    await sleep(120);
    const v = await hub.move(id, white.id, 0, 'e2e4');
    expect(v.clock.active).toBe('black');
    expect(started.clock.whiteMs - v.clock.whiteMs).toBeGreaterThanOrEqual(100);
    expect(v.clock.blackMs).toBe(900_000);
  });

  it('decides the game when a clock reaches zero', async () => {
    const hub = mkHub();
    const id = await newGame(1); // one second each
    await hub.join(id, white.id, false);
    await hub.join(id, black.id, false);
    await hub.start(id);
    await sleep(1200);
    const [row] = await db.select().from(schema.games).where(eq(schema.games.id, id));
    expect(row).toMatchObject({ status: 'completed', result: '0-1', termination: 'timeout', whiteMs: 0 });
  });

  it('gives 2 minutes to reconnect in games of 5 minutes or more, 1 minute in faster ones', async () => {
    const t = Date.now();
    const hub = mkHub(null, () => t);
    for (const [seconds, window] of [[600, 120_000], [300, 120_000], [180, 60_000], [60, 60_000]] as const) {
      const id = await newGame(seconds);
      await hub.join(id, black.id, false);
      const v = await hub.start(id);
      // White never arrived, so their window starts with the game.
      expect(v.disconnected).toEqual({ color: 'white', deadline: t + window });
    }
  });

  it('gives a disconnected player 60 seconds (shortened here) while their clock runs', async () => {
    const hub = mkHub(300);
    const id = await newGame();
    await hub.join(id, white.id, false);
    await hub.join(id, black.id, false);
    await hub.start(id);
    await hub.leave(id, white.id);
    const during = (await hub.snapshot(id, black.id, false)).view;
    expect(during.disconnected?.color).toBe('white');
    expect(during.clock.runningSince).not.toBeNull(); // clock keeps running
    // Reconnecting in time resumes the game.
    await sleep(100);
    const back = await hub.join(id, white.id, false);
    expect(back.view.disconnected).toBeNull();
    expect(back.view.status).toBe('in_progress');
    // Staying away too long forfeits.
    await hub.leave(id, white.id);
    await sleep(300);
    // The forfeit lands just after the window; allow a slow CI machine a moment to write it.
    let row: typeof schema.games.$inferSelect | undefined;
    for (let i = 0; i < 30; i++) {
      [row] = await db.select().from(schema.games).where(eq(schema.games.id, id));
      if (row?.status !== 'in_progress') break;
      await sleep(100);
    }
    expect(row).toMatchObject({ status: 'completed', result: '0-1', termination: 'abandoned' });
  });

  it('aborts for admin review when both players vanish', async () => {
    const hub = mkHub(200);
    const id = await newGame();
    await hub.start(id); // nobody connected
    await sleep(350);
    const [row] = await db.select().from(schema.games).where(eq(schema.games.id, id));
    expect(row).toMatchObject({ status: 'aborted', result: '*', termination: 'abandoned' });
  });

  it('recovers persisted games after a server restart (spec §9)', async () => {
    const first = mkHub();
    const id = await newGame();
    await first.join(id, white.id, false);
    await first.join(id, black.id, false);
    await first.start(id);
    await first.move(id, white.id, 0, 'e2e4');
    await first.move(id, black.id, 1, 'c7c5');
    first.close(); // "crash"

    const second = mkHub();
    expect(await second.recover()).toBeGreaterThanOrEqual(1);
    const { view } = await second.snapshot(id, white.id, false);
    expect(view).toMatchObject({ status: 'in_progress', moves: ['e2e4', 'c7c5'] });
    expect(view.clock.active).toBe('white');
    const next = await second.move(id, white.id, 2, 'g1f3');
    expect(next.san).toEqual(['e4', 'c5', 'Nf3']);
  });

  it('resigns', async () => {
    const hub = mkHub();
    const id = await newGame();
    await hub.start(id);
    expect(await hub.resign(id, black.id)).toMatchObject({ result: '1-0', termination: 'resignation' });
  });

  it('ends in a draw when the opponent accepts an offer', async () => {
    const hub = mkHub();
    const id = await newGame();
    await hub.start(id);
    await expect(hub.offerDraw(id, stranger.id)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await hub.offerDraw(id, white.id)).drawOffer).toBe('white');
    await expect(hub.offerDraw(id, white.id)).rejects.toMatchObject({ code: 'already_offered' });
    await expect(hub.respondDraw(id, white.id, true)).rejects.toMatchObject({ code: 'no_offer' });
    const v = await hub.respondDraw(id, black.id, true);
    expect(v).toMatchObject({ status: 'completed', result: '1/2-1/2', termination: 'draw_agreement', drawOffer: null });
    const [row] = await db.select().from(schema.games).where(eq(schema.games.id, id));
    expect(row.pgn).toContain('[Termination "draw_agreement"]');
  });

  it('handles declined offers, moving past an offer and repeat offers', async () => {
    const hub = mkHub();
    const id = await newGame();
    await hub.start(id);
    await hub.offerDraw(id, white.id);
    expect((await hub.respondDraw(id, black.id, false)).drawOffer).toBeNull();
    // No second offer until White has moved again.
    await expect(hub.offerDraw(id, white.id)).rejects.toMatchObject({ code: 'offer_limit' });
    await hub.move(id, white.id, 0, 'e2e4');
    expect((await hub.offerDraw(id, white.id)).drawOffer).toBe('white');
    // Black moves instead of answering: that declines it.
    expect((await hub.move(id, black.id, 1, 'e7e5')).drawOffer).toBeNull();
    // Offering when the opponent's offer is pending accepts it.
    await hub.offerDraw(id, black.id);
    expect(await hub.offerDraw(id, white.id)).toMatchObject({ result: '1/2-1/2', termination: 'draw_agreement' });
  });

  it('serves moves over Socket.IO with authenticated players', async () => {
    const hub = mkHub();
    const auth: AuthAdapter = {
      middleware: (_q, _s, n) => n(), authId: () => null, verifyToken: async (t) => t,
      profile: async (id) => ({ email: `${id}@test.local`, username: id }),
    };
    let io: IO | null = null;
    hub['events'] = { publish: (v) => io?.to(roomFor(v.id)).emit('game:state', v) };
    const http: Server = createServer();
    io = createSocketServer(http, { corsOrigins: [], auth, resolve: (a) => ensureUser(db, a, () => auth.profile(a)), hub });
    await new Promise<void>((r) => http.listen(0, r));
    const port = (http.address() as AddressInfo).port;
    const client = (token?: string): Promise<Socket> =>
      new Promise((resolve) => {
        const s = connect(`http://localhost:${port}`, { auth: token ? { token } : {}, transports: ['websocket'] });
        s.on('connect', () => resolve(s));
      });
    const emit = <T,>(s: Socket, ev: string, data: object) => new Promise<T>((r) => s.emit(ev, data, r));

    const id = await newGame();
    const ws = await client(`g_white_${run}`);
    const bs = await client(`g_black_${run}`);
    const anon = await client();
    // Friendly games are private: a signed-out socket can't watch.
    expect(await emit(anon, 'game:join', { gameId: id })).toMatchObject({ ok: false, error: 'forbidden' });
    expect(await emit<{ color: string }>(ws, 'game:join', { gameId: id })).toMatchObject({ ok: true, color: 'white' });
    expect(await emit<{ color: string }>(bs, 'game:join', { gameId: id })).toMatchObject({ ok: true, color: 'black' });
    await hub.start(id);
    const seen = new Promise<GameView>((r) => bs.on('game:state', (v: GameView) => v.moves.length === 1 && r(v)));
    expect(await emit(ws, 'game:move', { gameId: id, ply: 0, uci: 'e2e4' })).toMatchObject({ ok: true });
    expect((await seen).san).toEqual(['e4']);
    expect(await emit(ws, 'game:move', { gameId: id, ply: 1, uci: 'e7e5' })).toMatchObject({ ok: false, error: 'not_your_turn' });
    expect(await emit(bs, 'game:move', { gameId: id, ply: 1, uci: 'bogus' })).toMatchObject({ ok: false, error: 'invalid' });

    // A refresh: the socket drops and a new one joins; the position and clock are the server's.
    ws.disconnect();
    await sleep(50);
    const ws2 = await client(`g_white_${run}`);
    const rejoined = await emit<{ view: GameView }>(ws2, 'game:join', { gameId: id });
    expect(rejoined.view.moves).toEqual(['e2e4']);
    expect(rejoined.view.disconnected).toBeNull();

    [ws2, bs, anon].forEach((s) => s.disconnect());
    io.close();
  });

  it('lets anyone watch tournament games, counts watchers, and keeps friendly games private', async () => {
    const hub = mkHub();
    const t = await createTournament(db, white.id, {
      name: `Watch ${run}`, maxParticipants: 4,
      registrationClosesAt: new Date(Date.UTC(2033, 0, 1)).toISOString(), startsAt: new Date(Date.UTC(2033, 0, 2)).toISOString(),
    });
    const [round] = await db.insert(schema.tournamentRounds).values({ tournamentId: t.id, type: 'league', roundNumber: 1 }).returning();
    const [p] = await db.insert(schema.pairings).values({ roundId: round.id, boardNumber: 1, whitePlayerId: white.id, blackPlayerId: black.id }).returning();
    const id = (await createGame(db, { whitePlayerId: white.id, blackPlayerId: black.id, kind: 'league', pairingId: p.id, timeControl: { white: 900, black: 900, increment: 0 } })).id;
    await hub.start(id);

    // A signed-in stranger and a signed-out visitor can both watch.
    const a = await hub.join(id, stranger.id, false);
    expect(a.color).toBeNull();
    const b = await hub.join(id, null, false);
    expect(b.view.watchers).toBe(2);
    // Watchers can't play.
    await expect(hub.move(id, stranger.id, 0, 'e2e4')).rejects.toMatchObject({ code: 'forbidden' });
    await hub.leave(id, null);
    expect((await hub.snapshot(id, null, false)).view.watchers).toBe(1);
    // Players don't count as watchers.
    await hub.join(id, white.id, false);
    expect((await hub.snapshot(id, white.id, false)).view.watchers).toBe(1);

    expect((await liveGames(db, 500)).find((g) => g.id === id)).toMatchObject({ tournamentName: `Watch ${run}`, roundNumber: 1 });

    const friendly = await newGame();
    await expect(hub.join(friendly, stranger.id, false)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(hub.snapshot(friendly, null, false)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await liveGames(db, 500)).some((g) => g.id === friendly)).toBe(false);
  });

  it('runs game chat: spectators are kept from the players until the game ends', async () => {
    const hub = mkHub();
    const chat = new GameChat(db);
    const auth: AuthAdapter = {
      middleware: (_q, _s, n) => n(), authId: () => null, verifyToken: async (t) => t,
      profile: async (id) => ({ email: `${id}@test.local`, username: id }),
    };
    let io: IO | null = null;
    hub['events'] = { publish: (v) => io?.to(roomFor(v.id)).emit('game:state', v) };
    const http: Server = createServer();
    io = createSocketServer(http, { corsOrigins: [], auth, resolve: (a) => ensureUser(db, a, () => auth.profile(a)), hub, chat });
    await new Promise<void>((r) => http.listen(0, r));
    const port = (http.address() as AddressInfo).port;
    const client = (token?: string): Promise<Socket> =>
      new Promise((resolve) => {
        const s = connect(`http://localhost:${port}`, { auth: token ? { token } : {}, transports: ['websocket'] });
        s.on('connect', () => resolve(s));
      });
    const emit = <T,>(s: Socket, ev: string, data: object) => new Promise<T>((r) => s.emit(ev, data, r));
    const inbox = (s: Socket) => {
      const got: { text: string; role: string }[] = [];
      s.on('game:chat', (m) => got.push(m));
      return got;
    };

    const t = await createTournament(db, white.id, {
      name: `Chat ${run}`, maxParticipants: 4,
      registrationClosesAt: new Date(Date.UTC(2034, 0, 1)).toISOString(), startsAt: new Date(Date.UTC(2034, 0, 2)).toISOString(),
    });
    const [round] = await db.insert(schema.tournamentRounds).values({ tournamentId: t.id, type: 'league', roundNumber: 1 }).returning();
    const [p] = await db.insert(schema.pairings).values({ roundId: round.id, boardNumber: 1, whitePlayerId: white.id, blackPlayerId: black.id }).returning();
    const id = (await createGame(db, { whitePlayerId: white.id, blackPlayerId: black.id, kind: 'league', pairingId: p.id, timeControl: { white: 900, black: 900, increment: 0 } })).id;
    await hub.start(id);

    const ws = await client(`g_white_${run}`);
    const ss = await client(`g_stranger_${run}`);
    const anon = await client();
    const wIn = inbox(ws);
    const sIn = inbox(ss);
    for (const s of [ws, ss, anon]) expect(await emit(s, 'game:join', { gameId: id })).toMatchObject({ ok: true });

    expect(await emit(anon, 'game:chat', { gameId: id, text: 'hi' })).toMatchObject({ ok: false, error: 'unauthenticated' });
    expect(await emit(ws, 'game:chat', { gameId: id, text: '   ' })).toMatchObject({ ok: false, error: 'invalid' });
    expect(await emit(ws, 'game:chat', { gameId: id, text: 'Good luck!' })).toMatchObject({ ok: true, message: { role: 'white', text: 'Good luck!' } });
    expect(await emit(ss, 'game:chat', { gameId: id, text: 'Play Qh5' })).toMatchObject({ ok: true, message: { role: 'spectator' } });
    await sleep(150);
    expect(sIn.map((m) => m.text)).toEqual(['Good luck!', 'Play Qh5']);
    expect(wIn.map((m) => m.text)).toEqual(['Good luck!']);
    // History follows the same rule.
    expect((await chat.history(id, { color: 'white', live: true })).map((m) => m.text)).toEqual(['Good luck!']);
    expect((await chat.history(id, { color: null, live: true })).map((m) => m.text)).toEqual(['Good luck!', 'Play Qh5']);
    // Too fast.
    expect(await emit(ss, 'game:chat', { gameId: id, text: 'again' })).toMatchObject({ ok: false, error: 'rate_limited' });

    // After the game, players see everything.
    await hub.resign(id, black.id);
    expect((await chat.history(id, { color: 'white', live: false })).map((m) => m.text)).toEqual(['Good luck!', 'Play Qh5']);

    [ws, ss, anon].forEach((s) => s.disconnect());
    io.close();
  });

  it('refuses unknown games', async () => {
    const hub = mkHub();
    await expect(hub.snapshot('00000000-0000-0000-0000-000000000000', white.id, false)).rejects.toBeInstanceOf(GameError);
  });
});
