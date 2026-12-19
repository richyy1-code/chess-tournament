import { useMemo, useState } from 'react';
import { useParams } from 'react-router';
import type { Config } from 'chessground/config';
import type { Key } from 'chessground/types';
import { Game, type Promo } from '@ct/chess-engine';
import type { GameView } from '@ct/shared-types';
import { btn } from '../../components/ui.ts';
import { useSession } from '../authentication/auth.tsx';
import { Board } from './Board.tsx';
import { Clock, Countdown } from './Clock.tsx';
import { PromotionPicker } from './PromotionPicker.tsx';
import { useGameSocket } from './useGameSocket.ts';

const TERMINATION: Record<string, string> = {
  checkmate: 'by checkmate', resignation: 'by resignation', timeout: 'on time', stalemate: 'by stalemate',
  draw_agreement: 'by agreement', repetition: 'by repetition', insufficient_material: 'by insufficient material',
  fifty_move: 'by the 50-move rule', abandoned: 'by abandonment', admin_decision: 'by administrator decision',
};

function resultText(v: GameView) {
  if (v.status === 'aborted') return 'Game aborted: both players disconnected. An administrator will review it.';
  const how = v.termination ? ` ${TERMINATION[v.termination]}` : '';
  if (v.result === '1-0') return `${v.white.username} wins${how}.`;
  if (v.result === '0-1') return `${v.black.username} wins${how}.`;
  return `Draw${how}.`;
}

export function GamePage() {
  const { id = '' } = useParams();
  const s = useSession();
  const g = useGameSocket(id, s.token);
  const [pending, setPending] = useState<[string, string] | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);

  // Local rules copy for legal-move hints; the server still decides.
  const local = useMemo(() => {
    if (!g.view) return null;
    const game = new Game(g.view.startingFen);
    for (const m of g.view.moves) game.moveUci(m);
    return game;
  }, [g.view]);

  const v = g.view;
  const myTurn = !!v && !!g.color && v.status === 'in_progress' && v.clock.active === g.color;

  const send = async (uci: string) => {
    setMoveError(null);
    const r = await g.move(uci);
    if (!r.ok) setMoveError(r.message ?? r.error);
  };
  const draw = async (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) => {
    setMoveError(null);
    const r = await fn();
    if (!r.ok) setMoveError(r.message ?? r.error ?? 'Something went wrong');
  };

  const config = useMemo<Config>(() => {
    if (!v || !local) return {};
    const last = v.moves.at(-1);
    return {
      fen: local.fen,
      orientation: g.color ?? 'white',
      turnColor: local.turn,
      check: local.inCheck ? local.turn : false,
      lastMove: last ? ([last.slice(0, 2), last.slice(2, 4)] as Key[]) : undefined,
      viewOnly: !g.color || v.status !== 'in_progress',
      movable: {
        free: false,
        color: myTurn ? g.color! : undefined,
        dests: myTurn ? (local.dests() as Map<Key, Key[]>) : new Map(),
        showDests: true,
        events: {
          after: (orig: Key, dest: Key) => {
            if (local.isPromotion(orig as never, dest as never)) setPending([orig, dest]);
            else void send(`${orig}${dest}`);
          },
        },
      },
      premovable: { enabled: false },
      highlight: { lastMove: true, check: true },
      animation: { enabled: true, duration: 150 },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, local, g.color, myTurn]);

  if (!s.signedIn) return <p className="py-8 text-stone-400">Sign in to open this game.</p>;
  if (g.error) return <p className="py-8 text-red-400">{g.error}</p>;
  if (!v || !local) return <p className="py-8 text-stone-400">Connecting to the game…</p>;

  const flip = g.color === 'black';
  const top = flip ? 'white' : 'black';
  const bottom = flip ? 'black' : 'white';
  const rows: string[] = [];
  for (let i = 0; i < v.san.length; i += 2) rows.push(`${v.san[i]}  ${v.san[i + 1] ?? ''}`);
  const meAway = v.disconnected && v.disconnected.color === g.color;

  return (
    <div className="flex flex-wrap items-start justify-center gap-6 py-4">
      <div className="flex w-[min(92vw,600px)] flex-col gap-2">
        <Clock view={v} side={top} skew={g.skew} label={v[top].username} />
        <div className="relative">
          <Board config={config} />
          {pending && (
            <PromotionPicker
              color={g.color!}
              onPick={(p: Promo) => {
                const [o, d] = pending;
                setPending(null);
                void send(`${o}${d}${p}`);
              }}
            />
          )}
        </div>
        <Clock view={v} side={bottom} skew={g.skew} label={v[bottom].username} />
      </div>
      <aside className="flex w-72 flex-col gap-3">
        <p className="text-sm text-stone-400">
          {v.kind === 'friendly' ? 'Friendly game' : `${v.kind[0].toUpperCase()}${v.kind.slice(1)} game`} · {g.color ? `You play ${g.color}` : 'Watching'}
        </p>
        {g.conn !== 'online' && <p role="status" className="rounded-md bg-red-900/60 p-2 text-sm">Connection lost. Reconnecting… your clock keeps running.</p>}
        {v.status === 'in_progress' ? (
          <p className="text-lg font-semibold" role="status">{myTurn ? 'Your move.' : g.color ? "Opponent's move." : `${v.clock.active === 'white' ? 'White' : 'Black'} to move.`}</p>
        ) : v.status === 'scheduled' ? (
          <p className="text-lg font-semibold">The game hasn't started yet.</p>
        ) : (
          <p className="rounded-md bg-stone-800 p-3 text-lg font-semibold" role="status">{resultText(v)}</p>
        )}
        {v.disconnected && !meAway && (
          <p className="rounded-md bg-amber-900/50 p-2 text-sm">
            {v[v.disconnected.color].username} disconnected. They forfeit in <Countdown deadline={v.disconnected.deadline} skew={g.skew} /> s unless they return.
          </p>
        )}
        {moveError && <p className="text-sm text-red-400">{moveError}</p>}
        {g.color && v.status === 'in_progress' && v.drawOffer && v.drawOffer !== g.color && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm" role="alert">
            <p className="font-semibold">{v[v.drawOffer].username} offers a draw.</p>
            <div className="mt-2 flex gap-2">
              <button className={btn} onClick={() => void draw(() => g.respondDraw(true))}>Accept draw</button>
              <button className={btn} onClick={() => void draw(() => g.respondDraw(false))}>Decline</button>
            </div>
            {v.kind === 'armageddon' && <p className="mt-2 text-xs text-stone-300">Armageddon: a draw means Black wins the match.</p>}
          </div>
        )}
        {!g.color && v.status === 'in_progress' && v.drawOffer && (
          <p className="text-sm text-stone-400">{v[v.drawOffer].username} has offered a draw.</p>
        )}
        {g.color && v.status === 'in_progress' && !(v.drawOffer && v.drawOffer !== g.color) && (
          v.drawOffer === g.color
            ? <p className="text-sm text-stone-400" role="status">Draw offered. Waiting for your opponent.</p>
            : <button className={btn} onClick={() => void draw(() => g.offerDraw())}>Offer draw</button>
        )}
        {g.color && v.status === 'in_progress' && (
          confirmResign ? (
            <div className="flex gap-2">
              <button className={`${btn} border-red-500 text-red-300`} onClick={() => { setConfirmResign(false); void g.resign(); }}>Confirm resign</button>
              <button className={btn} onClick={() => setConfirmResign(false)}>Keep playing</button>
            </div>
          ) : (
            <button className={btn} onClick={() => setConfirmResign(true)}>Resign</button>
          )
        )}
        {rows.length > 0 && (
          <ol className="max-h-96 list-decimal overflow-y-auto rounded-md bg-stone-800 py-2 pl-9 font-mono text-sm">
            {rows.map((r, i) => <li key={i} className="whitespace-pre">{r}</li>)}
          </ol>
        )}
      </aside>
    </div>
  );
}
