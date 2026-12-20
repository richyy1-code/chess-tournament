import type { Color } from '@ct/shared-types';

const ORDER = ['q', 'r', 'b', 'n', 'p'] as const;
type Kind = (typeof ORDER)[number];
const VALUE: Record<Kind, number> = { q: 9, r: 5, b: 3, n: 3, p: 1 };
// Filled glyphs, drawn in the captured pieces' colour.
const GLYPH: Record<Kind, string> = { q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };

export interface MaterialBalance {
  /** Pieces each side is up, by type (what it has captured, net of the opponent's captures). */
  up: Record<Color, Record<Kind, number>>;
  /** Material lead in points (positive: White is ahead). */
  diff: number;
}

/**
 * Material from a FEN the way Lichess counts it: for each piece type, the
 * side with more of them shows the surplus as captured pieces, and the
 * point lead (Q 9, R 5, B/N 3, P 1) goes to whoever is ahead. Promotions
 * are handled naturally.
 */
export function materialBalance(fen: string): MaterialBalance {
  const board = fen.split(' ')[0];
  const count: Record<Color, Record<Kind, number>> = { white: { q: 0, r: 0, b: 0, n: 0, p: 0 }, black: { q: 0, r: 0, b: 0, n: 0, p: 0 } };
  for (const ch of board) {
    const k = ch.toLowerCase() as Kind;
    if (!(k in VALUE)) continue;
    count[ch === k ? 'black' : 'white'][k]++;
  }
  const up: MaterialBalance['up'] = { white: { q: 0, r: 0, b: 0, n: 0, p: 0 }, black: { q: 0, r: 0, b: 0, n: 0, p: 0 } };
  let diff = 0;
  for (const k of ORDER) {
    const d = count.white[k] - count.black[k];
    if (d > 0) up.white[k] = d;
    if (d < 0) up.black[k] = -d;
    diff += d * VALUE[k];
  }
  return { up, diff };
}

/** One side's captured pieces and point lead, e.g. ♟♟♝ +4. */
export function Material({ balance, side, className = '' }: { balance: MaterialBalance; side: Color; className?: string }) {
  const pieces = balance.up[side];
  const lead = side === 'white' ? balance.diff : -balance.diff;
  const captured: Color = side === 'white' ? 'black' : 'white';
  const any = ORDER.some((k) => pieces[k] > 0);
  const label = ORDER.filter((k) => pieces[k]).map((k) => `${pieces[k]} ${({ q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' })[k]}${pieces[k] > 1 ? 's' : ''}`).join(', ');
  return (
    <span className={`inline-flex min-h-5 items-center gap-1.5 text-lg leading-none ${className}`} aria-label={any || lead > 0 ? `Up ${label || 'nothing'}${lead > 0 ? `, +${lead}` : ''}` : 'No material lead'}>
      {ORDER.map((k) => (pieces[k] ? (
        <span key={k} className="flex -space-x-1.5" aria-hidden>
          {Array.from({ length: pieces[k] }, (_, i) => (
            <span key={i} className={captured === 'white' ? 'text-white [text-shadow:0_0_1px_#1e1b17,0_0_1px_#1e1b17]' : 'text-ink'}>{GLYPH[k]}</span>
          ))}
        </span>
      ) : null))}
      {lead > 0 && <span className="text-xs font-semibold tabular-nums opacity-80" aria-hidden>+{lead}</span>}
    </span>
  );
}
