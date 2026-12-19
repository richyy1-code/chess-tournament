import type { GameResult } from '@ct/shared-types';

export type PlayerId = string;

export interface Player {
  id: PlayerId;
  /** Used only to order players with equal standing (higher first). */
  rating: number;
}

/** A finished league game, or a bye (black === null). */
export interface LeagueGame {
  round: number;
  white: PlayerId;
  black: PlayerId | null;
  /** Ignored for byes. */
  result: GameResult;
}

export interface Pairing {
  board: number;
  white: PlayerId;
  /** null means a bye for `white`. */
  black: PlayerId | null;
}
