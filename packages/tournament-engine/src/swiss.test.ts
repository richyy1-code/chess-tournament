import { describe, it, expect } from 'vitest';
import { pairSwissRound } from './swiss.ts';
import { computeStandings, selectQualifiers } from './standings.ts';
import { defaultLeagueRounds } from './rules.ts';
import type { LeagueGame, Player } from './types.ts';
import type { GameResult } from '@ct/shared-types';

const mkPlayers = (n: number): Player[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${String(i + 1).padStart(3, '0')}`, seed: i + 1 }));

/** Small seeded PRNG so simulations are repeatable. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
}

function simulate(n: number, seed: number, rounds = defaultLeagueRounds(n)) {
  const players = mkPlayers(n);
  const games: LeagueGame[] = [];
  const rand = rng(seed);
  const perRound: ReturnType<typeof pairSwissRound>[] = [];
  for (let r = 1; r <= rounds; r++) {
    const pairings = pairSwissRound(players, games, r);
    perRound.push(pairings);
    for (const p of pairings) {
      const x = rand();
      const result: GameResult = x < 0.45 ? '1-0' : x < 0.8 ? '0-1' : '1/2-1/2';
      games.push({ round: r, white: p.white, black: p.black, result });
    }
  }
  return { players, games, perRound };
}

describe('pairSwissRound', () => {
  it('pairs everyone exactly once and gives one bye for odd counts', () => {
    const players = mkPlayers(7);
    const pairings = pairSwissRound(players, [], 1);
    const seen = pairings.flatMap((p) => [p.white, p.black]).filter(Boolean);
    expect(new Set(seen).size).toBe(7);
    expect(pairings.filter((p) => p.black === null)).toHaveLength(1);
    expect(pairings.at(-1)?.black).toBeNull();
    // Round 1 bye goes to the lowest-rated player.
    expect(pairings.at(-1)?.white).toBe('p007');
  });

  it('pairs within score groups in round 2', () => {
    const players = mkPlayers(4);
    const games: LeagueGame[] = [
      { round: 1, white: 'p001', black: 'p002', result: '1-0' },
      { round: 1, white: 'p003', black: 'p004', result: '1-0' },
    ];
    const pairings = pairSwissRound(players, games, 2);
    const pairOf = (id: string) => pairings.find((p) => p.white === id || p.black === id)!;
    const top = pairOf('p001');
    expect([top.white, top.black].sort()).toEqual(['p001', 'p003']);
    // Both winners were White, so they can't both be White again; the more balanced one adjusts.
    expect(top.board).toBe(1);
  });

  it('alternates colours when it can', () => {
    const players = mkPlayers(4);
    const games: LeagueGame[] = [
      { round: 1, white: 'p001', black: 'p004', result: '1-0' },
      { round: 1, white: 'p003', black: 'p002', result: '0-1' },
    ];
    const pairings = pairSwissRound(players, games, 2);
    // p001 (was White) meets p002 (was Black): p002 should get White.
    const top = pairings.find((p) => p.white === 'p001' || p.black === 'p001')!;
    expect(top).toMatchObject({ white: 'p002', black: 'p001' });
  });

  it.each([4, 5, 7, 8, 13, 16, 21, 33, 64, 101])('runs a full league for %i players without rematches or double byes', (n) => {
    for (let seed = 1; seed <= 5; seed++) {
      const { games, perRound, players } = simulate(n, seed);
      const pairsSeen = new Set<string>();
      for (const round of perRound) {
        const ids = round.flatMap((p) => [p.white, p.black]).filter(Boolean);
        expect(new Set(ids).size).toBe(n);
        for (const p of round) {
          if (!p.black) continue;
          const key = [p.white, p.black].sort().join('-');
          expect(pairsSeen.has(key), `rematch ${key}`).toBe(false);
          pairsSeen.add(key);
        }
      }
      const byes = games.filter((g) => g.black === null).map((g) => g.white);
      expect(new Set(byes).size).toBe(byes.length);
      // Colour balance: nobody is more than 2 games off after a league.
      for (const s of computeStandings(players, games)) {
        const diff = [...s.colors].reduce((d, c) => d + (c === 'w' ? 1 : c === 'b' ? -1 : 0), 0);
        expect(Math.abs(diff)).toBeLessThanOrEqual(2);
      }
    }
  });

  it('handles a large field quickly', () => {
    const t = performance.now();
    simulate(1000, 42);
    expect(performance.now() - t).toBeLessThan(5000);
  });
});

describe('standings and qualification', () => {
  it('scores, ranks and breaks ties', () => {
    const players = mkPlayers(4);
    const games: LeagueGame[] = [
      { round: 1, white: 'p001', black: 'p002', result: '1-0' },
      { round: 1, white: 'p003', black: 'p004', result: '1/2-1/2' },
      { round: 2, white: 'p004', black: 'p001', result: '0-1' },
      { round: 2, white: 'p002', black: 'p003', result: '1-0' },
    ];
    const s = computeStandings(players, games);
    expect(s.map((r) => [r.id, r.points])).toEqual([
      ['p001', 2], ['p002', 1], ['p004', 0.5], ['p003', 0.5],
    ]);
    // p004 and p003 tie on points; p004 met stronger opponents (Buchholz 2.5 vs 1.5).
    expect([s[2].buchholz, s[3].buchholz]).toEqual([2.5, 1.5]);
  });

  it('awards a bye one point', () => {
    const s = computeStandings(mkPlayers(3), [
      { round: 1, white: 'p003', black: null, result: '*' },
      { round: 1, white: 'p001', black: 'p002', result: '0-1' },
    ]);
    expect(s.find((r) => r.id === 'p003')).toMatchObject({ points: 1, hadBye: true });
  });

  it('ignores unfinished games', () => {
    const s = computeStandings(mkPlayers(2), [{ round: 1, white: 'p001', black: 'p002', result: '*' }]);
    expect(s.every((r) => r.points === 0)).toBe(true);
  });

  it('counts a double forfeit as a played game lost by both', () => {
    const s = computeStandings(mkPlayers(4), [
      { round: 1, white: 'p001', black: 'p002', result: '*', doubleForfeit: true },
      { round: 1, white: 'p003', black: 'p004', result: '1-0' },
    ]);
    expect(s.find((r) => r.id === 'p001')).toMatchObject({ points: 0, gamesPlayed: 1, wins: 0, opponents: [] });
    expect(s.find((r) => r.id === 'p002')).toMatchObject({ points: 0, gamesPlayed: 1 });
    // No tiebreak credit from a game nobody played.
    expect(s.find((r) => r.id === 'p001')!.buchholz).toBe(0);
  });

  it('twenty participants give eight qualifiers', () => {
    const { players, games } = simulate(20, 7);
    const q = selectQualifiers(players, games);
    expect(q).toHaveLength(8);
    expect(q).toEqual(computeStandings(players, games).slice(0, 8).map((s) => s.id));
  });
});

describe('players who leave mid-league', () => {
  it('keep their past results for opponents but drop out of the table and pairings', () => {
    const players = mkPlayers(4);
    const games: LeagueGame[] = [
      { round: 1, white: 'p001', black: 'p002', result: '1-0' },
      { round: 1, white: 'p003', black: 'p004', result: '0-1' },
    ];
    const left = players.filter((p) => p.id !== 'p002'); // p002 disqualified
    const table = computeStandings(left, games);
    expect(table.map((s) => s.id)).not.toContain('p002');
    expect(table.find((s) => s.id === 'p001')!.points).toBe(1);
    const pairs = pairSwissRound(left, games, 2);
    const seen = pairs.flatMap((p) => [p.white, p.black]);
    expect(seen).not.toContain('p002');
    expect(seen.filter(Boolean)).toHaveLength(3);
  });
});
