import { Chess, type Square } from 'chess.js';

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/**
 * True when the move in `uci` (played from `fen`) gives up material: the
 * piece that moved (a knight or bigger) can be taken and the exchange
 * leaves its side at least two points down. Used to spot brilliant moves,
 * which are sound sacrifices.
 */
export function isSacrifice(fen: string, uci: string): boolean {
  const c = new Chess(fen);
  let m;
  try {
    m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return false;
  }
  const moved = VALUE[m.promotion ?? m.piece];
  if (moved < 3) return false;
  const gained = m.captured ? VALUE[m.captured] : 0;
  const to = m.to as Square;
  const me = m.color;
  const them = me === 'w' ? 'b' : 'w';
  const defended = c.attackers(to, me).length > 0;
  // Who can take it: any attacker, but a king only if the piece is undefended.
  const takers = c.attackers(to, them)
    .map((sq) => c.get(sq)!.type)
    .filter((t) => t !== 'k' || !defended)
    .map((t) => VALUE[t]);
  if (!takers.length) return false;
  const cheapest = Math.min(...takers);
  // Net material after they take and (if defended) we take back once.
  const net = gained - moved + (defended ? cheapest : 0);
  return net <= -2;
}

/**
 * When a player runs out of time, the opponent wins only if they could
 * still possibly checkmate. A lone king, or a king with one bishop or
 * knight against a bare king, can't: the game is drawn (FIDE 6.9).
 */
export function canStillMate(fen: string, color: 'white' | 'black'): boolean {
  const c = new Chess(fen);
  const side = color === 'white' ? 'w' : 'b';
  const mine: string[] = [];
  const theirs: string[] = [];
  for (const row of c.board()) for (const p of row) if (p && p.type !== 'k') (p.color === side ? mine : theirs).push(p.type);
  if (mine.length === 0) return false;
  if (mine.length === 1 && (mine[0] === 'n' || mine[0] === 'b') && theirs.length === 0) return false;
  return true;
}
