import { describe, it, expect } from 'vitest';
import { materialBalance } from './Material.tsx';

describe('material balance', () => {
  it('is even at the start', () => {
    const b = materialBalance('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(b.diff).toBe(0);
    expect(Object.values(b.up.white).every((n) => n === 0)).toBe(true);
  });

  it('shows what each side has won, net of trades', () => {
    // White has taken a knight and a pawn; Black has taken a pawn. Pawns cancel out.
    const b = materialBalance('r1bqkbnr/ppp1pppp/8/8/8/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1');
    expect(b.up.white).toMatchObject({ n: 1, p: 0 });
    expect(b.up.black).toMatchObject({ n: 0, p: 0 });
    expect(b.diff).toBe(3);
  });

  it('counts promotions', () => {
    // Only kings and two white queens left (one was a promoted pawn).
    const b = materialBalance('4k3/8/8/8/8/8/8/QQ2K3 w - - 0 1');
    expect(b.up.white.q).toBe(2);
    expect(b.diff).toBe(18);
  });
});
