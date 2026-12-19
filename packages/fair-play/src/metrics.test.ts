import { describe, it, expect } from 'vitest';
import { classify, scoreFromUci, sideStats, type MoveEval } from './metrics.ts';

/** n white moves after the opening, each matching (or not) with a given loss. */
function moves(n: number, match: (i: number) => boolean, loss: (i: number) => number, extra: Partial<MoveEval> = {}): MoveEval[] {
  return Array.from({ length: n }, (_, i) => ({
    ply: 11 + i * 2, side: 'white', played: match(i) ? 'e2e4' : 'd2d4', best: 'e2e4',
    before: 30, after: 30 - loss(i), legalMoves: 20, ...extra,
  }));
}

describe('fair-play metrics', () => {
  it('measures match rate and average centipawn loss', () => {
    const s = sideStats(moves(10, (i) => i < 7, (i) => (i < 7 ? 0 : 50)), 'white');
    expect(s).toEqual({ analysedMoves: 10, matchRate: 0.7, acpl: 15 });
  });

  it('ignores the opening, forced moves, decided positions and the other side', () => {
    const evals: MoveEval[] = [
      ...moves(3, () => true, () => 0, { ply: 3 }), // opening
      ...moves(3, () => true, () => 0, { legalMoves: 1 }), // forced
      ...moves(3, () => true, () => 0, { before: 900, after: 900 }), // already won
      ...moves(3, () => true, () => 0, { side: 'black' }),
      ...moves(2, () => false, () => 80),
    ];
    expect(sideStats(evals, 'white')).toEqual({ analysedMoves: 2, matchRate: 0, acpl: 80 });
  });

  it('caps a single blunder and never counts gains as negative loss', () => {
    const s = sideStats([...moves(1, () => false, () => 3000), ...moves(1, () => true, () => -40)], 'white');
    expect(s.acpl).toBe(250); // (500 + 0) / 2
  });

  it('flags only engine-like play over enough moves', () => {
    expect(classify({ analysedMoves: 20, matchRate: 0.95, acpl: 6 })).toBe('high');
    expect(classify({ analysedMoves: 20, matchRate: 0.85, acpl: 18 })).toBe('medium');
    expect(classify({ analysedMoves: 20, matchRate: 0.95, acpl: 35 })).toBeNull(); // accurate choices, big losses elsewhere
    expect(classify({ analysedMoves: 20, matchRate: 0.6, acpl: 10 })).toBeNull(); // a strong human
    expect(classify({ analysedMoves: 8, matchRate: 1, acpl: 0 })).toBeNull(); // too short
  });

  it('turns mate scores into large finite numbers', () => {
    expect(scoreFromUci('mate', 3)).toBe(9970);
    expect(scoreFromUci('mate', -2)).toBe(-9980);
    expect(scoreFromUci('cp', -45)).toBe(-45);
  });
});
