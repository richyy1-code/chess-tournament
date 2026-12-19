import { Chess, SQUARES, type Square, type Move } from 'chess.js';

import type { Color } from '@ct/shared-types';
export type { Color };
export type Promo = 'q' | 'r' | 'b' | 'n';

/** Thin wrapper over chess.js that speaks chessground's vocabulary. */
export class Game {
  private chess = new Chess();

  get fen(): string {
    return this.chess.fen();
  }

  get turn(): Color {
    return this.chess.turn() === 'w' ? 'white' : 'black';
  }

  get inCheck(): boolean {
    return this.chess.inCheck();
  }

  /** Legal destinations per origin square, in the shape chessground wants. */
  dests(): Map<Square, Square[]> {
    const dests = new Map<Square, Square[]>();
    if (this.chess.isGameOver()) return dests;
    for (const s of SQUARES) {
      const ms = this.chess.moves({ square: s, verbose: true });
      if (ms.length) dests.set(s, ms.map((m) => m.to));
    }
    return dests;
  }

  /** True when moving orig→dest is a pawn reaching the last rank. */
  isPromotion(orig: Square, dest: Square): boolean {
    return this.chess
      .moves({ square: orig, verbose: true })
      .some((m) => m.to === dest && m.promotion !== undefined);
  }

  move(orig: Square, dest: Square, promotion?: Promo): Move | null {
    try {
      return this.chess.move({ from: orig, to: dest, promotion });
    } catch {
      return null;
    }
  }

  undo(): Move | null {
    return this.chess.undo();
  }

  reset(): void {
    this.chess.reset();
  }

  lastMove(): [Square, Square] | undefined {
    const h = this.chess.history({ verbose: true });
    const m = h[h.length - 1];
    return m ? [m.from, m.to] : undefined;
  }

  history(): string[] {
    return this.chess.history();
  }

  pgn(): string {
    return this.chess.pgn();
  }

  loadPgn(pgn: string): boolean {
    try {
      this.chess.loadPgn(pgn);
      return true;
    } catch {
      return false;
    }
  }

  status(): string {
    const c = this.chess;
    const side = this.turn === 'white' ? 'White' : 'Black';
    const other = this.turn === 'white' ? 'Black' : 'White';
    if (c.isCheckmate()) return `Checkmate. ${other} wins.`;
    if (c.isStalemate()) return 'Draw by stalemate.';
    if (c.isInsufficientMaterial()) return 'Draw by insufficient material.';
    if (c.isThreefoldRepetition()) return 'Draw by threefold repetition.';
    if (c.isDraw()) return 'Draw by the 50-move rule.';
    return c.inCheck() ? `${side} to move, in check.` : `${side} to move.`;
  }

  isGameOver(): boolean {
    return this.chess.isGameOver();
  }
}
