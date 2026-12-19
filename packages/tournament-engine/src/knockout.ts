import type { GameResult } from '@ct/shared-types';
import type { PlayerId } from './types.ts';

/**
 * Standard seeding order for a bracket of size n (a power of two):
 * seeds 1 and 2 can only meet in the final, 1-4 in the semis, and so on.
 * For n=8: [1,8,4,5,2,7,3,6].
 */
export function seedOrder(n: number): number[] {
  if (n < 2 || (n & (n - 1)) !== 0) throw new RangeError('Bracket size must be a power of two >= 2');
  let order = [1, 2];
  while (order.length < n) {
    const size = order.length * 2;
    order = order.flatMap((s) => [s, size + 1 - s]);
  }
  return order;
}

export interface Matchup {
  /** Position in the round, from 1. */
  slot: number;
  /** Higher seed: White in game 1. */
  playerA: PlayerId;
  playerB: PlayerId;
}

/** First knockout round from qualifiers listed best first. */
export function firstRoundMatchups(qualifiers: PlayerId[]): Matchup[] {
  const order = seedOrder(qualifiers.length);
  const out: Matchup[] = [];
  for (let i = 0; i < order.length; i += 2) {
    out.push({ slot: i / 2 + 1, playerA: qualifiers[order[i] - 1], playerB: qualifiers[order[i + 1] - 1] });
  }
  return out;
}

/**
 * Next round from the previous round's winners, in slot order. The winner of
 * the lower slot is player A, which keeps the bracket's seeding stable.
 */
export function nextRoundMatchups(winnersInSlotOrder: PlayerId[]): Matchup[] {
  if (winnersInSlotOrder.length < 2 || winnersInSlotOrder.length % 2) throw new RangeError('Need an even number of winners');
  const out: Matchup[] = [];
  for (let i = 0; i < winnersInSlotOrder.length; i += 2) {
    out.push({ slot: i / 2 + 1, playerA: winnersInSlotOrder[i], playerB: winnersInSlotOrder[i + 1] });
  }
  return out;
}

export interface MatchGame {
  white: PlayerId;
  black: PlayerId;
  result: GameResult;
}

export type MatchupState =
  | { kind: 'next_game'; gameNumber: 1 | 2 | 3; white: PlayerId; black: PlayerId }
  | { kind: 'armageddon'; white: PlayerId; black: PlayerId }
  | { kind: 'decided'; winner: PlayerId; loser: PlayerId; score: { a: number; b: number }; armageddon: boolean };

/**
 * Where a three-game matchup stands (spec §3E). Game 1: A is White.
 * Game 2: B is White. Game 3: random colours (rng() < 0.5 means A is White).
 * 1.5-1.5 goes to Armageddon; Black advances on a draw.
 *
 * `rng` is only called when game 3's colours are needed. The caller must
 * store the drawn colours so they stay fixed.
 */
export function matchupState(
  m: Pick<Matchup, 'playerA' | 'playerB'>,
  games: MatchGame[],
  armageddon: MatchGame | null,
  rng: () => number = Math.random,
): MatchupState {
  const { playerA: a, playerB: b } = m;
  const finished = games.filter((g) => g.result !== '*');
  if (finished.length !== games.length) throw new Error('Pass only finished games');
  if (games.length > 3) throw new Error('A matchup has at most three games');

  let sa = 0;
  let sb = 0;
  for (const g of games) {
    if (!((g.white === a && g.black === b) || (g.white === b && g.black === a))) throw new Error('Game does not belong to this matchup');
    const whitePts = g.result === '1-0' ? 1 : g.result === '0-1' ? 0 : 0.5;
    if (g.white === a) { sa += whitePts; sb += 1 - whitePts; }
    else { sb += whitePts; sa += 1 - whitePts; }
  }
  const score = { a: sa, b: sb };

  // A player reaching 2 points cannot be caught.
  if (sa >= 2 || sb >= 2) {
    return sa > sb
      ? { kind: 'decided', winner: a, loser: b, score, armageddon: false }
      : { kind: 'decided', winner: b, loser: a, score, armageddon: false };
  }
  if (games.length === 0) return { kind: 'next_game', gameNumber: 1, white: a, black: b };
  if (games.length === 1) return { kind: 'next_game', gameNumber: 2, white: b, black: a };
  if (games.length === 2) {
    const aWhite = rng() < 0.5;
    return { kind: 'next_game', gameNumber: 3, white: aWhite ? a : b, black: aWhite ? b : a };
  }
  if (sa !== sb) {
    return sa > sb
      ? { kind: 'decided', winner: a, loser: b, score, armageddon: false }
      : { kind: 'decided', winner: b, loser: a, score, armageddon: false };
  }
  // 1.5-1.5: Armageddon. Colours: the player who was Black in game 3 takes White.
  const g3 = games[2];
  const armWhite = g3.black;
  const armBlack = g3.white;
  if (!armageddon || armageddon.result === '*') return { kind: 'armageddon', white: armWhite, black: armBlack };
  if (armageddon.white !== armWhite || armageddon.black !== armBlack) throw new Error('Armageddon colours do not match');
  const winner = armageddon.result === '1-0' ? armWhite : armBlack; // draw: Black advances
  return { kind: 'decided', winner, loser: winner === a ? b : a, score, armageddon: true };
}
