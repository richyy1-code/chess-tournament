/**
 * Load test: many games played at once over Socket.IO against a running API.
 *
 *   DEV_AUTH=true API on :3001, then
 *   npx tsx scripts/load-test.ts [games=100] [moves=60] [api=http://localhost:3001]
 *
 * Each game has two socket clients that play random legal moves as fast as
 * the server accepts them, with a chat line now and then. Reports move
 * round-trip times and any errors. Needs DEV_AUTH (dev sign-in and the
 * dev-only friendly-game endpoint), so it can never run against production.
 */
import { Chess } from 'chess.js';
import { io, type Socket } from 'socket.io-client';

const GAMES = Number(process.argv[2] ?? 100);
const MOVES = Number(process.argv[3] ?? 60);
const API = process.argv[4] ?? 'http://localhost:3001';
const run = Math.random().toString(36).slice(2, 7);
const token = (name: string) => `dev:${name}`;

async function http(path: string, name: string, body?: unknown) {
  const res = await fetch(`${API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${token(name)}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

function connect(name: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(API, { auth: { token: token(name) }, transports: ['websocket'], reconnection: false });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

function emit<T>(s: Socket, ev: string, data: unknown): Promise<T> {
  return new Promise((resolve) => s.emit(ev, data, resolve));
}

const latencies: number[] = [];
const errors = new Map<string, number>();
const note = (e: string) => errors.set(e, (errors.get(e) ?? 0) + 1);

async function playGame(i: number) {
  const white = `lw${i}_${run}`;
  const black = `lb${i}_${run}`;
  await Promise.all([http('/api/me', white), http('/api/me', black)]);
  const { id } = (await http('/api/dev/games', white, { white, black, minutes: 30 })) as { id: string };
  const [ws, bs] = await Promise.all([connect(white), connect(black)]);
  for (const s of [ws, bs]) {
    const r = await emit<{ ok: boolean; error?: string }>(s, 'game:join', { gameId: id });
    if (!r.ok) note(`join:${r.error}`);
  }
  const chess = new Chess();
  let ply = 0;
  while (ply < MOVES && !chess.isGameOver()) {
    const legal = chess.moves({ verbose: true });
    const m = legal[Math.floor(Math.random() * legal.length)];
    const uci = m.from + m.to + (m.promotion ?? '');
    const s = chess.turn() === 'w' ? ws : bs;
    const t0 = performance.now();
    const r = await emit<{ ok: boolean; error?: string }>(s, 'game:move', { gameId: id, ply, uci });
    latencies.push(performance.now() - t0);
    if (!r.ok) {
      note(`move:${r.error}`);
      break;
    }
    chess.move(m);
    ply++;
    if (ply === 20) {
      const c = await emit<{ ok: boolean; error?: string }>(s, 'game:chat', { gameId: id, text: `gg ${ply}` });
      if (!c.ok) note(`chat:${c.error}`);
    }
  }
  if (!chess.isGameOver()) {
    const r = await emit<{ ok: boolean; error?: string }>(ws, 'game:resign', { gameId: id });
    if (!r.ok) note(`resign:${r.error}`);
  }
  ws.close();
  bs.close();
  return ply;
}

const pct = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];

const t0 = performance.now();
const results = await Promise.allSettled(Array.from({ length: GAMES }, (_, i) => playGame(i)));
const secs = (performance.now() - t0) / 1000;
for (const r of results) if (r.status === 'rejected') note(`game:${String(r.reason).slice(0, 80)}`);
latencies.sort((a, b) => a - b);
const plies = results.reduce((n, r) => n + (r.status === 'fulfilled' ? r.value : 0), 0);
console.log(JSON.stringify({
  games: GAMES, sockets: GAMES * 2, moves: plies, seconds: Number(secs.toFixed(1)),
  movesPerSecond: Number((plies / secs).toFixed(0)),
  moveRoundTripMs: { p50: Math.round(pct(latencies, 50)), p95: Math.round(pct(latencies, 95)), p99: Math.round(pct(latencies, 99)), max: Math.round(latencies.at(-1) ?? 0) },
  errors: Object.fromEntries(errors),
}, null, 2));
process.exit(errors.size ? 1 : 0);
