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
  const get = (id: PlayerId) => {
    const r = recs.get(id);
    if (!r) throw new Error(`Unknown player ${id}`);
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
    if (g.black === null || g.result === '*') continue;
    const w = get(g.white);
    const b = get(g.black);
    const pts = pointsFor(g.result);
    w.buchholz += b.points;
    b.buchholz += w.points;
    w.sonnebornBerger += pts.white * b.points;
    b.sonnebornBerger += pts.black * w.points;
  }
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
