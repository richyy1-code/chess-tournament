import { describe, it, expect } from 'vitest';
import { Game } from './game.ts';

describe('Game', () => {
  it('starts with 20 legal moves for white', () => {
    const g = new Game();
    const total = [...g.dests().values()].reduce((n, d) => n + d.length, 0);
    expect(total).toBe(20);
    expect(g.turn).toBe('white');
  });

  it('rejects illegal moves', () => {
    const g = new Game();
    expect(g.move('e2', 'e5')).toBeNull();
    expect(g.turn).toBe('white');
  });

  it('detects fool\'s mate and stops offering moves', () => {
    const g = new Game();
    g.move('f2', 'f3'); g.move('e7', 'e5'); g.move('g2', 'g4'); g.move('d8', 'h4');
    expect(g.isGameOver()).toBe(true);
    expect(g.status()).toBe('Checkmate. Black wins.');
    expect(g.dests().size).toBe(0);
  });

  it('handles promotion', () => {
    const g = new Game();
    for (const [a, b] of [['h2','h4'],['g7','g5'],['h4','g5'],['h7','h6'],['g5','h6'],['g8','f6'],['h6','h7'],['f6','g8']] as const) {
      expect(g.move(a, b)).not.toBeNull();
    }
    expect(g.isPromotion('e2', 'e4')).toBe(false);
    expect(g.isPromotion('h7', 'g8')).toBe(true);
    const m = g.move('h7', 'g8', 'n');
    expect(m?.san).toBe('hxg8=N');
  });

  it('supports castling and undo', () => {
    const g = new Game();
    for (const [a, b] of [['e2','e4'],['e7','e5'],['g1','f3'],['b8','c6'],['f1','c4'],['g8','f6']] as const) g.move(a, b);
    expect(g.dests().get('e1')).toContain('g1');
    expect(g.move('e1', 'g1')?.san).toBe('O-O');
    g.undo();
    expect(g.turn).toBe('white');
    expect(g.lastMove()).toEqual(['g8', 'f6']);
  });
});

describe('Game (server helpers)', () => {
  it('plays UCI moves and reports endings', () => {
    const g = new Game();
    for (const m of ['f2f3', 'e7e5', 'g2g4']) expect(g.moveUci(m)).not.toBeNull();
    expect(g.moveUci('zz')).toBeNull();
    expect(g.moveUci('e1e5')).toBeNull();
    expect(g.ending()).toBeNull();
    g.moveUci('d8h4');
    expect(g.ending()).toEqual({ result: '0-1', termination: 'checkmate' });
    expect(g.ply).toBe(4);
  });
});

import { canStillMate, isSacrifice } from './material.ts';

describe('material helpers', () => {
  it('spots sacrifices but not fair trades', () => {
    // Bxf7+ in the Italian: bishop for a pawn, defended by nothing → sacrifice.
    expect(isSacrifice('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 3', 'c4f7')).toBe(true);
    // Nxe5 just wins a pawn: nothing can take the knight back.
    expect(isSacrifice('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 2', 'f3e5')).toBe(false);
    // A quiet developing move is no sacrifice.
    expect(isSacrifice('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'g1f3')).toBe(false);
    // Pawn moves never count.
    expect(isSacrifice('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e2e4')).toBe(false);
  });

  it('knows when a side can no longer checkmate', () => {
    expect(canStillMate('8/8/4k3/8/8/8/3QK3/8 w - - 0 1', 'white')).toBe(true);
    expect(canStillMate('8/8/4k3/8/8/8/3QK3/8 w - - 0 1', 'black')).toBe(false); // lone king
    expect(canStillMate('8/8/4k3/8/8/8/3NK3/8 w - - 0 1', 'white')).toBe(false); // K+N v K
    expect(canStillMate('8/8/4k3/4p3/8/8/3NK3/8 w - - 0 1', 'white')).toBe(true); // K+N v K+P can still mate
  });
});
