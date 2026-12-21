import type { GameResult } from '@ct/shared-types';

export type PlayerId = string;

export interface Player {
  id: PlayerId;
  /** Registration order (1 = first). Used only to order players with equal standing. */
  seed: number;
}

/** A finished league game, or a bye (black === null). */
export interface LeagueGame {
  round: number;
  white: PlayerId;
  black: PlayerId | null;
  /** Ignored for byes. */
  result: GameResult;
  /** Neither player turned up: counts as played, and lost, for both (no points). */
  doubleForfeit?: boolean;
}

export interface Pairing {
  board: number;
  white: PlayerId;
  /** null means a bye for `white`. */
  black: PlayerId | null;
}
