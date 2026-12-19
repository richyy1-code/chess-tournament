import { describe, it, expect } from 'vitest';
import { moveKind, reviewGame, winPercent } from './review.ts';

describe('game review', () => {
  it('maps scores to winning chances', () => {
    expect(winPercent(0)).toBe(50);
    expect(winPercent(300)).toBeGreaterThan(70);
    expect(winPercent(-300)).toBeLessThan(30);
    expect(winPercent(10_000)).toBeCloseTo(winPercent(1000));
  });

  it('labels moves by how much they throw away', () => {
    expect(moveKind(40, true)).toBe('best');
    expect(moveKind(2, false)).toBe('good');
    expect(moveKind(6, false)).toBe('inaccuracy');
    expect(moveKind(12, false)).toBe('mistake');
    expect(moveKind(30, false)).toBe('blunder');
  });

  it('reviews a short game from both sides', () => {
    // 1. e4 (best) e5 (fine) 2. Qh5 (dubious) g6?? blunders nothing here but the score says so.
    const moves = [
      { uci: 'e2e4', san: 'e4' }, { uci: 'e7e5', san: 'e5' }, { uci: 'd1h5', san: 'Qh5' }, { uci: 'g8f6', san: 'Nf6' },
    ];
    // Scores are for the side to move.
    const evals = [
      { best: 'e2e4', bestSan: 'e4', score: 30 },   // W to move: +0.30
      { best: 'e7e5', bestSan: 'e5', score: -30 },  // B to move: White +0.30
      { best: 'g1f3', bestSan: 'Nf3', score: 30 },  // W: +0.30
      { best: 'b8c6', bestSan: 'Nc6', score: 20 },  // B to move, Black +0.20 after Qh5
      { best: 'h5f7', bestSan: 'Qxf7#', score: 10_000 - 10 }, // W mates in 1 after Nf6??
    ];
    const r = reviewGame(moves, evals);
    expect(r.moves.map((m) => m.kind)).toEqual(['best', 'best', 'good', 'blunder']);
    expect(r.moves[3]).toMatchObject({ side: 'black', before: -20, after: 9990, bestSan: 'Nc6' });
    expect(r.sides.black.blunders).toBe(1);
    expect(r.sides.white.accuracy).toBeGreaterThan(r.sides.black.accuracy);
  });

  it('works when Black moves first', () => {
    const r = reviewGame([{ uci: 'e7e5', san: 'e5' }], [{ best: 'e7e5', bestSan: 'e5', score: 0 }, { best: 'a2a3', bestSan: 'a3', score: 0 }], 'black');
    expect(r.moves[0].side).toBe('black');
  });
});
