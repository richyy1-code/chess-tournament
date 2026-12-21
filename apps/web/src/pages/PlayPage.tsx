import { useEffect, useMemo, useRef, useState } from 'react';
import { buzzEnd, buzzMove } from '../features/gameplay/haptics.ts';
import type { Config } from 'chessground/config';
import type { Key } from 'chessground/types';
import { Board } from '../features/gameplay/Board.tsx';
import { PromotionPicker } from '../features/gameplay/PromotionPicker.tsx';
import { useLocalGame } from '../features/gameplay/useLocalGame.ts';
import { Material, materialBalance } from '../features/gameplay/Material.tsx';
import { FlipVertical2, RotateCcw, Undo2 } from 'lucide-react';
import { btn } from '../components/ui.ts';
import { useRubberBand } from '../components/motion.tsx';


export function PlayPage() {
  const g = useLocalGame();
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const movesRef = useRubberBand<HTMLOListElement>();
  // A soft vibration when a move is added (not on undo or reset).
  const count = useRef(g.history.length);
  useEffect(() => {
    if (g.history.length > count.current) buzzMove(g.history.at(-1));
    count.current = g.history.length;
  }, [g.history]);
  // When the game ends on the board: the game-over vibration (the mated king tips over below).
  const wasOver = useRef(g.over);
  useEffect(() => {
    if (g.over && !wasOver.current) {
      const mate = g.inCheck;
      setTimeout(() => buzzEnd(mate ? 'win' : 'draw'), 250);
    }
    wasOver.current = g.over;
  }, [g.over, g.inCheck]);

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
    <div className="flex flex-wrap items-start justify-center gap-6">
      <div className="flex w-[min(92vw,560px,calc(100dvh-11rem))] min-w-72 flex-col gap-1.5">
        <Material balance={materialBalance(g.fen)} side={orientation === 'white' ? 'black' : 'white'} className="px-1" />
        <div className="relative" data-fallen={(g.over && g.inCheck && g.turn) || undefined}>
          <Board config={config} />
          {g.pendingPromotion && <PromotionPicker color={g.turn} onPick={g.promote} />}
        </div>
        <Material balance={materialBalance(g.fen)} side={orientation} className="px-1" />
      </div>
      <aside className="flex w-full max-w-sm flex-col gap-3 lg:w-72">
        <div className="card p-4">
          <p className="text-xs uppercase tracking-wide text-muted">Practice</p>
          <p className="mt-1 text-xl font-semibold" role="status">{g.status}</p>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <button className={btn} onClick={g.reset} title="New game" aria-label="New game"><RotateCcw className="size-4" /></button>
          <button className={btn} onClick={g.undo} disabled={g.history.length === 0} title="Undo" aria-label="Undo"><Undo2 className="size-4" /></button>
          <button className={btn} onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))} title="Flip board" aria-label="Flip board"><FlipVertical2 className="size-4" /></button>
        </div>
        {rows.length > 0 && (
          <ol ref={movesRef} className="card max-h-80 list-decimal overflow-y-auto py-3 pl-10 pr-3 font-mono text-sm marker:text-muted">
            {rows.map((r, i) => <li key={i} className="whitespace-pre py-0.5">{r}</li>)}
          </ol>
        )}
      </aside>
    </div>
  );
}
