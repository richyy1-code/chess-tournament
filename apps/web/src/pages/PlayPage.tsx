import { useMemo, useState } from 'react';
import type { Config } from 'chessground/config';
import type { Key } from 'chessground/types';
import { Board } from '../features/gameplay/Board.tsx';
import { PromotionPicker } from '../features/gameplay/PromotionPicker.tsx';
import { useLocalGame } from '../features/gameplay/useLocalGame.ts';

const btn =
  'rounded-md border border-stone-600 bg-stone-800 px-3 py-2 text-sm hover:bg-stone-700 focus-visible:outline-2 focus-visible:outline-amber-400 disabled:opacity-40';

export function PlayPage() {
  const g = useLocalGame();
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');

  const config = useMemo<Config>(
    () => ({
      fen: g.fen,
      orientation,
      turnColor: g.turn,
      check: g.inCheck ? g.turn : false,
      lastMove: g.lastMove as Key[] | undefined,
      movable: { free: false, color: g.over ? undefined : g.turn, dests: g.dests as Map<Key, Key[]>, showDests: true, events: { after: g.onMove } },
      premovable: { enabled: false },
      highlight: { lastMove: true, check: true },
      animation: { enabled: true, duration: 180 },
    }),
    [g.fen, g.turn, g.inCheck, g.lastMove, g.dests, g.over, g.onMove, orientation],
  );

  const rows: string[] = [];
  for (let i = 0; i < g.history.length; i += 2) rows.push(`${g.history[i]}  ${g.history[i + 1] ?? ''}`);

  return (
    <div className="flex flex-wrap items-start justify-center gap-6 py-4">
      <div className="relative w-[min(92vw,560px)]">
        <Board config={config} />
        {g.pendingPromotion && <PromotionPicker color={g.turn} onPick={g.promote} />}
      </div>
      <aside className="flex w-64 flex-col gap-3">
        <p className="text-sm text-stone-400">Practice board: two players take turns on this screen.</p>
        <p className="font-semibold" role="status">{g.status}</p>
        <div className="flex flex-wrap gap-2">
          <button className={btn} onClick={g.reset}>New game</button>
          <button className={btn} onClick={g.undo} disabled={g.history.length === 0}>Undo</button>
          <button className={btn} onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}>Flip board</button>
        </div>
        {rows.length > 0 && (
          <ol className="max-h-80 list-decimal overflow-y-auto rounded-md bg-stone-800 py-2 pl-9 font-mono text-sm">
            {rows.map((r, i) => <li key={i} className="whitespace-pre">{r}</li>)}
          </ol>
        )}
      </aside>
    </div>
  );
}
