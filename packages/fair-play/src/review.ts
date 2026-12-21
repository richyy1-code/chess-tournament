/**
 * Game review: turns per-position engine evaluations into a move-by-move
 * report (best move, evaluation, mistakes) and an accuracy per side.
 * Pure, so it is tested without Stockfish.
 */
import type { Side } from './metrics.ts';

/** Engine output for one position. Scores are centipawns for the side to move. */
export interface PositionEval {
  best: string;
  bestSan: string | null;
  score: number;
  /**
   * The engine's second choice from the same search (MultiPV 2), or null
   * when there was only one legal move. Missing on reviews made before it
   * was recorded.
   */
  second?: { move: string; score: number } | null;
}

/**
 * Move labels, in the style players know from chess sites:
 * brilliant (a sound sacrifice), great (the only good move), best,
 * excellent, good, inaccuracy, mistake, miss (failing to punish the
 * opponent's error) and blunder.
 */
export type MoveKind = 'book' | 'brilliant' | 'great' | 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'miss' | 'blunder';
export const MOVE_KINDS: MoveKind[] = ['book', 'brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'miss', 'blunder'];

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
  /** How many moves got each label. */
  counts: Record<MoveKind, number>;
}

/** Winning chances for a centipawn score, 0–100 (the curve Lichess uses). */
export function winPercent(cp: number): number {
  const c = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

/**
 * Thresholds, in percentage points of winning chances lost (the same
 * scale as chess.com's "expected points" ×100):
 * excellent < 2, good < 5, inaccuracy < 10, mistake < 20, blunder ≥ 20.
 */
export const REVIEW = { best: 0.5, excellent: 2, good: 5, inaccuracy: 10, mistake: 20, onlyMove: 15, missAfter: 10, alreadyWon: 97 } as const;

export interface MoveContext {
  /** The engine's top choice was played. */
  isBest: boolean;
  /** Winning chances (mover's view) before the move, with best play. */
  beforeWin: number;
  /** Winning chances (mover's view) after the move. */
  afterWin: number;
  /** How far the engine's second choice trailed its first, in points; null if unknown. */
  gapToSecond?: number | null;
  /** The move gave up material. */
  sacrifice?: boolean;
  /** The opponent's previous move lost this many points (a chance to punish it). */
  opponentDrop?: number;
}

export function moveKind(drop: number, isBestOrCtx: boolean | MoveContext): MoveKind {
  const c: MoveContext = typeof isBestOrCtx === 'boolean' ? { isBest: isBestOrCtx, beforeWin: 50, afterWin: 50 } : isBestOrCtx;
  const top = c.isBest || drop < REVIEW.best;
  if (drop < REVIEW.excellent && c.sacrifice && c.afterWin >= 50 && c.beforeWin < REVIEW.alreadyWon) return 'brilliant';
  if (c.isBest && (c.gapToSecond ?? 0) >= REVIEW.onlyMove && c.beforeWin < REVIEW.alreadyWon && c.afterWin >= 30) return 'great';
  if (top) return 'best';
  if (drop < REVIEW.excellent) return 'excellent';
  if (drop < REVIEW.good) return 'good';
  if ((c.opponentDrop ?? 0) >= REVIEW.missAfter && drop < REVIEW.mistake && drop >= REVIEW.good) return 'miss';
  if (drop < REVIEW.inaccuracy) return 'inaccuracy';
  if (drop < REVIEW.mistake) return 'mistake';
  return 'blunder';
}

/** Per-move accuracy from the drop in winning chances (Lichess's formula), 0–100. */
const moveAccuracy = (drop: number) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * drop) - 3.1669));

/**
 * `evals[i]` is the position before move i (so there are moves.length + 1).
 * `firstSide` is the side to move in the starting position. `sacrifices[i]`
 * says whether move i gave up material (for brilliant moves). `book[i]` says
 * move i is still known opening theory; it's labelled "book" whatever the engine thinks.
 */
export function reviewGame(moves: { uci: string; san: string }[], evals: PositionEval[], firstSide: Side = 'white', sacrifices: boolean[] = [], book: boolean[] = []) {
  if (evals.length !== moves.length + 1) throw new Error('need one evaluation per position');
  const sideAt = (i: number): Side => ((i % 2 === 0) === (firstSide === 'white') ? 'white' : 'black');
  const white = (i: number) => (sideAt(i) === 'white' ? evals[i].score : -evals[i].score);
  const reviewed: ReviewedMove[] = [];
  moves.forEach((m, i) => {
    const side = sideAt(i);
    const e = evals[i];
    const before = white(i);
    const after = white(i + 1);
    const sign = side === 'white' ? 1 : -1;
    const beforeWin = winPercent(e.score);
    // The played move's score, from the same search when it was one of the
    // engine's top two (less noise than comparing two separate searches).
    const isBest = m.uci === e.best;
    const playedScore = isBest ? e.score : e.second && m.uci === e.second.move ? e.second.score : sign * after;
    const afterWin = winPercent(playedScore);
    const drop = Math.max(0, beforeWin - afterWin);
    // A forced move (no second choice) is never "great".
    const gapToSecond = e.second ? beforeWin - winPercent(e.second.score) : null;
    const kind: MoveKind = book[i] ? 'book' : moveKind(drop, {
      isBest, beforeWin, afterWin, gapToSecond, sacrifice: sacrifices[i] ?? false,
      opponentDrop: i > 0 ? reviewed[i - 1].drop : 0,
    });
    reviewed.push({
      ply: i + 1, side, uci: m.uci, san: m.san, best: e.best, bestSan: e.bestSan,
      before, after, drop: Math.round(drop * 10) / 10, kind,
    });
  });
  const sides = {} as Record<Side, SideReview>;
  for (const side of ['white', 'black'] as Side[]) {
    const mine = reviewed.filter((r) => r.side === side);
    const acc = mine.length ? mine.reduce((s, r) => s + moveAccuracy(r.drop), 0) / mine.length : 0;
    const counts = Object.fromEntries(MOVE_KINDS.map((k) => [k, mine.filter((r) => r.kind === k).length])) as Record<MoveKind, number>;
    sides[side] = {
      accuracy: Math.round(acc * 10) / 10,
      inaccuracies: counts.inaccuracy,
      mistakes: counts.mistake + counts.miss,
      blunders: counts.blunder,
      counts,
    };
  }
  return { moves: reviewed, sides };
}
