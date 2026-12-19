import { Chess, SQUARES, type Square, type Move } from 'chess.js';

import type { Color } from '@ct/shared-types';
export type { Color };
export type Promo = 'q' | 'r' | 'b' | 'n';

/** Thin wrapper over chess.js that speaks chessground's vocabulary. */
export class Game {
  private chess: Chess;

  constructor(fen?: string) {
    this.chess = new Chess(fen);
  }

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

  /** Play a move given in UCI (e2e4, e7e8q). Returns null if illegal. */
  moveUci(uci: string): Move | null {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
    return this.move(uci.slice(0, 2) as Square, uci.slice(2, 4) as Square, (uci[4] as Promo | undefined) ?? undefined);
  }

  get ply(): number {
    return this.chess.history().length;
  }

  /** How the game ended, if it has, in our termination vocabulary. */
  ending(): { result: '1-0' | '0-1' | '1/2-1/2'; termination: 'checkmate' | 'stalemate' | 'insufficient_material' | 'repetition' | 'fifty_move' } | null {
    const c = this.chess;
    if (c.isCheckmate()) return { result: c.turn() === 'w' ? '0-1' : '1-0', termination: 'checkmate' };
    if (c.isStalemate()) return { result: '1/2-1/2', termination: 'stalemate' };
    if (c.isInsufficientMaterial()) return { result: '1/2-1/2', termination: 'insufficient_material' };
    if (c.isThreefoldRepetition()) return { result: '1/2-1/2', termination: 'repetition' };
    if (c.isDraw()) return { result: '1/2-1/2', termination: 'fifty_move' };
    return null;
  }

  setHeader(key: string, value: string): void {
    this.chess.setHeader(key, value);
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
