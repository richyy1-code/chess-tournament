import { POINTS, pointsFor, qualifierCount } from './rules.ts';
import type { LeagueGame, Player, PlayerId } from './types.ts';

export interface PlayerRecord {
  id: PlayerId;
  seed: number;
  points: number;
  wins: number;
  gamesPlayed: number;
  /** Opponents met, in round order (byes excluded). */
  opponents: PlayerId[];
  /** Colour history: 'w' / 'b' for games, '-' for byes. */
  colors: string;
  hadBye: boolean;
  buchholz: number;
  sonnebornBerger: number;
}

export interface Standing extends PlayerRecord {
  rank: number;
}

/**
 * Build each player's record from finished games. Unfinished games ('*')
 * are ignored so standings only ever reflect verified results.
 */
export function buildRecords(players: Player[], games: LeagueGame[]): Map<PlayerId, PlayerRecord> {
  const recs = new Map<PlayerId, PlayerRecord>();
  for (const p of players) {
    recs.set(p.id, {
      id: p.id, seed: p.seed, points: 0, wins: 0, gamesPlayed: 0, opponents: [],
      colors: '', hadBye: false, buchholz: 0, sonnebornBerger: 0,
    });
  }
  // A player who left (withdrew or was disqualified) still appears in past
  // games: their results stand for their opponents, and their score counts
  // toward opponents' tiebreaks, but they're left out of the table and pairings.
  const gone = new Set<PlayerId>();
  const get = (id: PlayerId) => {
    let r = recs.get(id);
    if (!r) {
      r = { id, seed: Number.MAX_SAFE_INTEGER, points: 0, wins: 0, gamesPlayed: 0, opponents: [], colors: '', hadBye: false, buchholz: 0, sonnebornBerger: 0 };
      recs.set(id, r);
      gone.add(id);
    }
    return r;
  };
  const ordered = [...games].sort((a, b) => a.round - b.round);
  for (const g of ordered) {
    if (g.black === null) {
      const r = get(g.white);
      r.points += POINTS.bye;
      r.hadBye = true;
      r.colors += '-';
      continue;
    }
    if (g.doubleForfeit) {
      // A loss for both: on record as played, no points, no opponent for tiebreaks.
      const w = get(g.white);
      const b = get(g.black);
      w.gamesPlayed++;
      b.gamesPlayed++;
      w.colors += 'w';
      b.colors += 'b';
      continue;
    }
    if (g.result === '*') continue;
    const w = get(g.white);
    const b = get(g.black);
    const pts = pointsFor(g.result);
    w.points += pts.white;
    b.points += pts.black;
    if (pts.white === 1) w.wins++;
    if (pts.black === 1) b.wins++;
    w.gamesPlayed++;
    b.gamesPlayed++;
    w.opponents.push(b.id);
    b.opponents.push(w.id);
    w.colors += 'w';
    b.colors += 'b';
  }
  // Tiebreaks need everyone's final points, so compute them in a second pass.
  for (const g of ordered) {
    if (g.black === null || g.result === '*' || g.doubleForfeit) continue;
    const w = get(g.white);
    const b = get(g.black);
    const pts = pointsFor(g.result);
    w.buchholz += b.points;
    b.buchholz += w.points;
    w.sonnebornBerger += pts.white * b.points;
    b.sonnebornBerger += pts.black * w.points;
  }
  for (const id of gone) recs.delete(id);
  return recs;
}

/**
 * League tiebreak order (spec §3D leaves the rules to us):
 * points, Buchholz, Sonneborn-Berger, wins, registration order, then id for a stable order.
 */
export function compareRecords(a: PlayerRecord, b: PlayerRecord): number {
  return (
    b.points - a.points ||
    b.buchholz - a.buchholz ||
    b.sonnebornBerger - a.sonnebornBerger ||
    b.wins - a.wins ||
    a.seed - b.seed ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export function computeStandings(players: Player[], games: LeagueGame[]): Standing[] {
  return [...buildRecords(players, games).values()]
    .sort(compareRecords)
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

/** Top Q players by league standing, best first (spec §3D). */
export function selectQualifiers(players: Player[], games: LeagueGame[]): PlayerId[] {
  const q = qualifierCount(players.length);
  return computeStandings(players, games).slice(0, q).map((s) => s.id);
}
