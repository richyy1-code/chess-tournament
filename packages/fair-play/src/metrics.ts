/**
 * Fair-play metrics (spec milestone 7). Pure functions over engine
 * evaluations, so they're tested without running Stockfish.
 *
 * A report is a signal for a human to review, never an automatic verdict.
 */

export type Side = 'white' | 'black';

/** One analysed move. Scores are centipawns from the mover's point of view. */
export interface MoveEval {
  ply: number; // 1-based
  side: Side;
  played: string; // UCI
  best: string; // engine's best move in the position before
  /** Engine score of the position before the move (best play). */
  before: number;
  /** Engine score after the move actually played. */
  after: number;
  /** Legal moves available; forced moves (1) say nothing about strength. */
  legalMoves: number;
}

export interface SideStats {
  analysedMoves: number;
  /** Share of analysed moves that matched the engine's first choice, 0 to 1. */
  matchRate: number;
  /** Average centipawn loss over analysed moves. */
  acpl: number;
}

export type Risk = 'medium' | 'high';

export const FAIR_PLAY = {
  /** Skip book moves: the first N plies are ignored. */
  openingPlies: 10,
  /** Skip positions already decided beyond this score; any move wins or loses. */
  decidedCp: 400,
  /** Cap a single move's loss so one blunder doesn't dominate the average. */
  maxLossCp: 500,
  /** Too few moves gives no signal. */
  minMoves: 12,
  high: { matchRate: 0.9, acpl: 12 },
  medium: { matchRate: 0.8, acpl: 20 },
} as const;

/** Mate scores become large finite numbers so they can be averaged and capped. */
export function scoreFromUci(kind: 'cp' | 'mate', value: number): number {
  if (kind === 'cp') return value;
  return value > 0 ? 10_000 - value * 10 : -10_000 - value * 10;
}

export function sideStats(evals: MoveEval[], side: Side, opts = FAIR_PLAY): SideStats {
  const counted = evals.filter((e) =>
    e.side === side &&
    e.ply > opts.openingPlies &&
    e.legalMoves > 1 &&
    Math.abs(e.before) <= opts.decidedCp);
  if (!counted.length) return { analysedMoves: 0, matchRate: 0, acpl: 0 };
  let matches = 0;
  let loss = 0;
  for (const e of counted) {
    if (e.played === e.best) matches++;
    loss += Math.min(opts.maxLossCp, Math.max(0, e.before - e.after));
  }
  return {
    analysedMoves: counted.length,
    matchRate: round(matches / counted.length, 3),
    acpl: round(loss / counted.length, 1),
  };
}

/** Both thresholds must hold: engine-like choices and near-zero loss. */
export function classify(s: SideStats, opts = FAIR_PLAY): Risk | null {
  if (s.analysedMoves < opts.minMoves) return null;
  if (s.matchRate >= opts.high.matchRate && s.acpl <= opts.high.acpl) return 'high';
  if (s.matchRate >= opts.medium.matchRate && s.acpl <= opts.medium.acpl) return 'medium';
  return null;
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
