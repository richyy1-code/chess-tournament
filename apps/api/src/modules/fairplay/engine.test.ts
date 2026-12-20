import { describe, it, expect, afterAll } from 'vitest';
import { StockfishEngine } from './engine.ts';

describe('Stockfish engine', () => {
  const engine = new StockfishEngine();
  afterAll(() => engine.close());

  it('finds mate in one and scores it as winning', async () => {
    // White to move: Qh5xf7# (scholar's mate).
    const e = await engine.evaluate('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', 8);
    expect(e.best).toBe('h5f7');
    expect(e.score).toBeGreaterThan(9000);
  }, 20_000);

  it('answers positions in order', async () => {
    const [a, b] = await Promise.all([
      engine.evaluate('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 6),
      engine.evaluate('4k3/8/8/8/8/8/8/3QK3 w - - 0 1', 6),
    ]);
    expect(Math.abs(a.score)).toBeLessThan(100);
    expect(b.score).toBeGreaterThan(500);
  }, 20_000);

  it('reports the second-best move when asked, and only-move positions', async () => {
    const e = await engine.evaluate('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', 8, { lines: 2 });
    expect(e.best).toBe('h5f7');
    expect(e.second).toBeTruthy();
    expect(e.second!.move).not.toBe('h5f7');
    expect(e.second!.score).toBeLessThan(e.score);
    // Stalemate, so no moves at all: no second choice.
    const forced = await engine.evaluate('k7/8/1Q6/8/8/8/8/6K1 b - - 0 1', 6, { lines: 2 });
    expect(forced.second ?? null).toBeNull();
    // Back to a single line.
    const single = await engine.evaluate('4k3/8/8/8/8/8/8/3QK3 w - - 0 1', 6);
    expect(single.second).toBeUndefined();
  }, 30_000);
});
