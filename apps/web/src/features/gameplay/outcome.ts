import type { GameView } from '@ct/shared-types';

export type Outcome = 'win' | 'loss' | 'draw' | 'end';

export const TERMINATION: Record<string, string> = {
  checkmate: 'by checkmate', resignation: 'by resignation', timeout: 'on time', stalemate: 'by stalemate',
  draw_agreement: 'by agreement', repetition: 'by repetition', insufficient_material: 'by insufficient material',
  fifty_move: 'by the 50-move rule', abandoned: 'by abandonment', admin_decision: 'by administrator decision',
};

/** How a finished game went for `me` (null when watching), with the words for the card. */
export function outcomeFor(v: GameView, me: 'white' | 'black' | null): { outcome: Outcome; title: string; detail: string } {
  const how = v.termination ? TERMINATION[v.termination] ?? '' : '';
  const winner = v.result === '1-0' ? 'white' : v.result === '0-1' ? 'black' : v.kind === 'armageddon' ? 'black' : null;
  const detail = v.result === '1/2-1/2' && v.kind === 'armageddon'
    ? 'Draw in Armageddon, so Black takes the match.'
    : how ? `${how[0]!.toUpperCase()}${how.slice(1)}.` : '';
  if (!me) {
    return winner
      ? { outcome: 'end', title: `${v[winner].username} wins`, detail }
      : { outcome: 'end', title: 'Draw', detail };
  }
  if (!winner) return { outcome: 'draw', title: 'Draw', detail };
  return winner === me ? { outcome: 'win', title: 'You won!', detail } : { outcome: 'loss', title: 'You lost', detail };
}

/** The side whose king tips over at the end: the loser of a decided game (Black wins an Armageddon draw). */
export function loserOf(v: Pick<GameView, 'status' | 'result' | 'kind'>): 'white' | 'black' | null {
  if (v.status !== 'completed') return null;
  if (v.result === '1-0') return 'black';
  if (v.result === '0-1') return 'white';
  return v.kind === 'armageddon' ? 'white' : null;
}
