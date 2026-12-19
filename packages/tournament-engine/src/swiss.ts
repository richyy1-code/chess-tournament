import { buildRecords, type PlayerRecord } from './standings.ts';
import type { LeagueGame, Pairing, Player, PlayerId } from './types.ts';

/**
 * Swiss pairings for the next league round (spec §3B):
 * 1. Group by score (players are paired with the nearest score available).
 * 2. Never repeat an opponent if any valid pairing avoids it.
 * 3. Balance colours.
 * 4. Odd count: bye to the lowest-ranked player who hasn't had one.
 *
 * Deterministic: the same inputs always give the same pairings.
 */
export function pairSwissRound(players: Player[], games: LeagueGame[], round: number): Pairing[] {
  if (players.length < 2) throw new RangeError('Need at least two players to pair');
  const recs = buildRecords(players, games);
  const ranked = [...recs.values()].sort(pairingOrder);

  let bye: PlayerRecord | null = null;
  let pool = ranked;
  let pairs: [PlayerRecord, PlayerRecord][] | null = null;

  if (ranked.length % 2 === 1) {
    // Lowest ranked first; players who already had a bye only as a last resort.
    const candidates = [...ranked].reverse().sort((a, b) => Number(a.hadBye) - Number(b.hadBye));
    for (const c of candidates) {
      const rest = ranked.filter((r) => r !== c);
      const strict = pairAll(rest, false);
      if (strict) {
        bye = c;
        pool = rest;
        pairs = strict;
        break;
      }
    }
    if (!pairs) {
      bye = candidates[0];
      pool = ranked.filter((r) => r !== bye);
    }
  }
  pairs ??= pairAll(pool, false) ?? pairAll(pool, true);
  if (!pairs) throw new Error('Could not pair round'); // unreachable: relaxed pairing always succeeds

  const out: Pairing[] = pairs
    .map(([a, b], i) => colorPair(a, b, i))
    .sort((x, y) => boardOrder(recs, x, y))
    .map((p, i) => ({ board: i + 1, ...p }));
  if (bye) out.push({ board: out.length + 1, white: bye.id, black: null });
  void round;
  return out;
}

function pairingOrder(a: PlayerRecord, b: PlayerRecord): number {
  return b.points - a.points || b.rating - a.rating || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Highest-scoring boards first. */
function boardOrder(recs: Map<PlayerId, PlayerRecord>, x: Omit<Pairing, 'board'>, y: Omit<Pairing, 'board'>) {
  const top = (p: Omit<Pairing, 'board'>) => {
    const a = recs.get(p.white)!;
    const b = recs.get(p.black!)!;
    return pairingOrder(a, b) <= 0 ? a : b;
  };
  const sum = (p: Omit<Pairing, 'board'>) => recs.get(p.white)!.points + recs.get(p.black!)!.points;
  return sum(y) - sum(x) || pairingOrder(top(x), top(y));
}

const STEP_BUDGET = 200_000;

/**
 * Pair everyone in rank order with backtracking. With allowRematch=false a
 * repeat pairing is never used; returns null if that is impossible.
 */
function pairAll(list: PlayerRecord[], allowRematch: boolean): [PlayerRecord, PlayerRecord][] | null {
  let steps = 0;
  const met = (a: PlayerRecord, b: PlayerRecord) => a.opponents.includes(b.id);

  const go = (rest: PlayerRecord[]): [PlayerRecord, PlayerRecord][] | null => {
    if (rest.length === 0) return [];
    if (++steps > STEP_BUDGET) return null;
    const [p, ...others] = rest;
    const options = others
      .map((q, i) => ({ q, i }))
      .filter(({ q }) => allowRematch || !met(p, q))
      .sort((x, y) =>
        Math.abs(p.points - x.q.points) - Math.abs(p.points - y.q.points) ||
        Number(allowRematch && met(p, x.q)) - Number(allowRematch && met(p, y.q)) ||
        colorClash(p, x.q) - colorClash(p, y.q) ||
        x.i - y.i,
      );
    for (const { q } of options) {
      const sub = go(others.filter((o) => o !== q));
      if (sub) return [[p, q], ...sub];
    }
    return null;
  };
  return go(list);
}

/** Colour each player is due: +1 white, -1 black, 0 no preference. */
function due(r: PlayerRecord): number {
  const played = r.colors.replace(/-/g, '');
  const diff = [...played].reduce((n, c) => n + (c === 'w' ? 1 : -1), 0);
  if (diff !== 0) return diff > 0 ? -1 : 1;
  const last = played.at(-1);
  return last === 'w' ? -1 : last === 'b' ? 1 : 0;
}

function colorClash(a: PlayerRecord, b: PlayerRecord): number {
  const da = due(a);
  return da !== 0 && da === due(b) ? 1 : 0;
}

function imbalance(r: PlayerRecord): number {
  const played = r.colors.replace(/-/g, '');
  return Math.abs([...played].reduce((n, c) => n + (c === 'w' ? 1 : -1), 0));
}

function colorPair(a: PlayerRecord, b: PlayerRecord, index: number): Omit<Pairing, 'board'> {
  const [hi, lo] = pairingOrder(a, b) <= 0 ? [a, b] : [b, a];
  const dh = due(hi);
  const dl = due(lo);
  let hiWhite: boolean;
  if (dh !== dl) {
    hiWhite = dh === 1 || dl === -1;
  } else if (dh !== 0) {
    // Both due the same colour: the more imbalanced player gets it, else the higher ranked.
    const ih = imbalance(hi);
    const il = imbalance(lo);
    const hiGets = ih !== il ? ih > il : true;
    hiWhite = hiGets ? dh === 1 : dh !== 1;
  } else {
    // No history (round 1): alternate by board.
    hiWhite = index % 2 === 0;
  }
  return hiWhite ? { white: hi.id, black: lo.id } : { white: lo.id, black: hi.id };
}
