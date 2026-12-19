import { useCallback, useMemo, useRef, useState } from 'react';
import { Game, type Promo } from '@ct/chess-engine';

type Sq = Parameters<Game['move']>[0];

/** Same-screen game state. Online games move to the server in milestone 4. */
export function useLocalGame() {
  const game = useRef(new Game()).current;
  const [version, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);
  const [pending, setPending] = useState<[Sq, Sq] | null>(null);

  const onMove = useCallback((orig: string, dest: string) => {
    const o = orig as Sq;
    const d = dest as Sq;
    if (game.isPromotion(o, d)) setPending([o, d]);
    else {
      game.move(o, d);
      bump();
    }
  }, [game]);

  const promote = (p: Promo) => {
    if (pending) game.move(pending[0], pending[1], p);
    setPending(null);
    bump();
  };

  const snapshot = useMemo(
    () => ({
      fen: game.fen,
      turn: game.turn,
      inCheck: game.inCheck,
      dests: game.dests(),
      lastMove: game.lastMove(),
      history: game.history(),
      status: game.status(),
      over: game.isGameOver(),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version],
  );

  return {
    ...snapshot,
    pendingPromotion: pending !== null,
    onMove,
    promote,
    undo: () => { setPending(null); game.undo(); bump(); },
    reset: () => { setPending(null); game.reset(); bump(); },
  };
}
