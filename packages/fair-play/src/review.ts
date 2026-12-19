/**
 * Game review: turns per-position engine evaluations into a move-by-move
 * report (best move, evaluation, mistakes) and an accuracy per side.
 * Pure, so it is tested without Stockfish.
 */
import type { Side } from './metrics.ts';

/** Engine output for one position. Score is centipawns for the side to move. */
export interface PositionEval {
  best: string;
  bestSan: string | null;
  score: number;
}

export type MoveKind = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

export interface ReviewedMove {
  ply: number; // 1-based
  side: Side;
  uci: string;
  san: string;
  best: string;
  bestSan: string | null;
  /** Evaluation before and after the move, centipawns from White's point of view. */
  before: number;
  after: number;
  /** How much the mover's winning chances dropped, in percentage points (0–100). */
  drop: number;
  kind: MoveKind;
}

export interface SideReview {
  accuracy: number;
  inaccuracies: number;
  mistakes: number;
  blunders: number;
}

/** Winning chances for a centipawn score, 0–100 (the curve Lichess uses). */
export function winPercent(cp: number): number {
  const c = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

/** Drops in winning chances (percentage points) that mark a bad move. */
export const REVIEW = { inaccuracy: 5, mistake: 10, blunder: 15 } as const;

export function moveKind(drop: number, isBest: boolean): MoveKind {
  if (isBest) return 'best';
  if (drop >= REVIEW.blunder) return 'blunder';
  if (drop >= REVIEW.mistake) return 'mistake';
  if (drop >= REVIEW.inaccuracy) return 'inaccuracy';
  return 'good';
}

/** Per-move accuracy from the drop in winning chances (Lichess's formula), 0–100. */
const moveAccuracy = (drop: number) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * drop) - 3.1669));

/**
 * `evals[i]` is the position before move i (so there are moves.length + 1).
 * `firstSide` is the side to move in the starting position.
 */
export function reviewGame(moves: { uci: string; san: string }[], evals: PositionEval[], firstSide: Side = 'white') {
  if (evals.length !== moves.length + 1) throw new Error('need one evaluation per position');
  const white = (i: number) => {
    const sideToMove: Side = (i % 2 === 0) === (firstSide === 'white') ? 'white' : 'black';
    return sideToMove === 'white' ? evals[i].score : -evals[i].score;
  };
  const reviewed: ReviewedMove[] = moves.map((m, i) => {
    const side: Side = (i % 2 === 0) === (firstSide === 'white') ? 'white' : 'black';
    const before = white(i);
    const after = white(i + 1);
    const sign = side === 'white' ? 1 : -1;
    const drop = Math.max(0, winPercent(sign * before) - winPercent(sign * after));
    const isBest = m.uci === evals[i].best;
    return {
      ply: i + 1, side, uci: m.uci, san: m.san, best: evals[i].best, bestSan: evals[i].bestSan,
      before, after, drop: Math.round(drop * 10) / 10, kind: moveKind(drop, isBest),
    };
  });
  const sides = {} as Record<Side, SideReview>;
  for (const side of ['white', 'black'] as Side[]) {
    const mine = reviewed.filter((r) => r.side === side);
    const acc = mine.length ? mine.reduce((s, r) => s + moveAccuracy(r.drop), 0) / mine.length : 0;
    sides[side] = {
      accuracy: Math.round(acc * 10) / 10,
      inaccuracies: mine.filter((r) => r.kind === 'inaccuracy').length,
      mistakes: mine.filter((r) => r.kind === 'mistake').length,
      blunders: mine.filter((r) => r.kind === 'blunder').length,
    };
  }
  return { moves: reviewed, sides };
}
