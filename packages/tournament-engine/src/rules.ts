/**
 * Pure tournament rules from spec v1.0. No I/O here: the API and workers
 * call these functions and persist the results.
 */
import { RULES, type GameResult } from '@ct/shared-types';

/** Can a tournament start with this many locked participants? */
export function canStart(participants: number): boolean {
  return participants >= RULES.minParticipants;
}

/** Default number of Swiss league rounds for N locked participants. */
export function defaultLeagueRounds(participants: number): number {
  if (!canStart(participants)) throw new RangeError(`Need at least ${RULES.minParticipants} participants`);
  if (participants <= 7) return 2;
  if (participants <= 15) return 3;
  return 4;
}

/** Smallest power of two that is >= n (n >= 1). */
export function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/** Knockout qualifiers: Q = max(4, 2^ceil(log2(ceil(N/4)))). */
export function qualifierCount(participants: number): number {
  if (!canStart(participants)) throw new RangeError(`Need at least ${RULES.minParticipants} participants`);
  return Math.max(4, nextPowerOfTwo(Math.ceil(participants / 4)));
}

export const POINTS = { win: 1, draw: 0.5, loss: 0, bye: 1 } as const;

/** League points for each side of a finished game. */
export function pointsFor(result: GameResult): { white: number; black: number } {
  switch (result) {
    case '1-0':
      return { white: POINTS.win, black: POINTS.loss };
    case '0-1':
      return { white: POINTS.loss, black: POINTS.win };
    case '1/2-1/2':
      return { white: POINTS.draw, black: POINTS.draw };
    case '*':
      throw new Error('Game is not finished');
  }
}
