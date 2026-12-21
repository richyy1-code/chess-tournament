import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import type { Config } from 'chessground/config';
import type { Key } from 'chessground/types';
import { Game, type Promo } from '@ct/chess-engine';
import type { GameView } from '@ct/shared-types';
import { Check, Cpu, Eye, Flag, Handshake } from 'lucide-react';
import { btn, btnDanger, btnPrimary } from '../../components/ui.ts';
import { SwapIcon, usePulse, useRubberBand } from '../../components/motion.tsx';
import { useSession } from '../authentication/auth.tsx';
import { Board } from './Board.tsx';
import { Clock, Countdown } from './Clock.tsx';
import { PromotionPicker } from './PromotionPicker.tsx';
import { useGameSocket } from './useGameSocket.ts';
import { ChatPanel } from './ChatPanel.tsx';
import { Material, materialBalance } from './Material.tsx';
import { NextGame } from './NextGame.tsx';

const TERMINATION: Record<string, string> = {
  checkmate: 'by checkmate', resignation: 'by resignation', timeout: 'on time', stalemate: 'by stalemate',
  draw_agreement: 'by agreement', repetition: 'by repetition', insufficient_material: 'by insufficient material',
  fifty_move: 'by the 50-move rule', abandoned: 'by abandonment', admin_decision: 'by administrator decision',
};

/** Plain words for moves the server turned down; the board is redrawn from its position. */
const MOVE_ERRORS: Record<string, string> = {
  stale: 'The board was out of date and has been refreshed. Play your move again.',
  not_your_turn: 'The board was out of date and has been refreshed.',
  rate_limited: 'Too fast. Play your move again.',
};

function resultText(v: GameView) {
  if (v.status === 'aborted' && v.kind === 'league' && v.termination === 'abandoned') return 'Neither player turned up. It counts as a loss for both.';
  if (v.status === 'aborted') return 'Game aborted. An admin will review it.';
  const how = v.termination ? ` ${TERMINATION[v.termination]}` : '';
  if (v.result === '1-0') return `${v.white.username} wins${how}.`;
  if (v.result === '0-1') return `${v.black.username} wins${how}.`;
  if (v.termination === 'timeout') return 'Draw. Time ran out, but the other side had too little material to checkmate.';
  return `Draw${how}.`;
}

export function GamePage() {
  const { id = '' } = useParams();
  const s = useSession();
  const g = useGameSocket(id, s.token, s.me?.id);
  const [pending, setPending] = useState<[string, string] | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [offered, setOffered] = useState(false);
  const pulse = usePulse();
  const movesRef = useRubberBand<HTMLOListElement>();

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
    if (!r.ok) setMoveError(MOVE_ERRORS[r.error] ?? r.message ?? r.error);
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
        // Your colour stays movable all game: on the opponent's turn a move becomes a premove.
        color: g.color && v.status === 'in_progress' ? g.color : undefined,
        dests: myTurn ? (local.dests() as Map<Key, Key[]>) : new Map(),
        showDests: true,
        events: {
          after: (orig: Key, dest: Key) => {
            if (local.isPromotion(orig as never, dest as never)) setPending([orig, dest]);
            else void send(`${orig}${dest}`);
          },
        },
      },
      // A premove is queued on the opponent's turn and played the moment it's yours (if still legal).
      // Right-click or tap an empty square to cancel it.
      premovable: { enabled: true, showDests: true },
      highlight: { lastMove: true, check: true },
      animation: { enabled: true, duration: 150 },
    };
    // g.rev: redraw from the server's position after a move that didn't go through.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, local, g.color, myTurn, g.rev]);

  if (g.error) {
    return <p className="py-16 text-center text-rose-700">{g.error === 'You are not playing in this game' && !s.signedIn ? 'Sign in to open this game.' : g.error}</p>;
  }
  if (!v || !local) return <div className="mx-auto aspect-square w-[min(92vw,600px,calc(100dvh-15rem))] min-w-72 animate-pulse rounded-xl bg-ink/[0.03]" />;

  const flip = g.color === 'black';
  const top = flip ? 'white' : 'black';
  const bottom = flip ? 'black' : 'white';
  const rows: string[] = [];
  for (let i = 0; i < v.san.length; i += 2) rows.push(`${v.san[i]}  ${v.san[i + 1] ?? ''}`);
  const meAway = v.disconnected && v.disconnected.color === g.color;
  const balance = materialBalance(v.fen);

  const myOffer = v.drawOffer === g.color || offered;
  const theirOffer = !!g.color && !!v.drawOffer && v.drawOffer !== g.color;
  const live = v.status === 'in_progress';

  return (
    <div className="flex flex-wrap items-start justify-center gap-6">
      <div className="flex w-[min(92vw,600px,calc(100dvh-15rem))] min-w-72 flex-col gap-3">
        <Clock view={v} side={top} skew={g.skew} label={v[top].username} extra={<Material balance={balance} side={top} />} />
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
        <Clock view={v} side={bottom} skew={g.skew} label={v[bottom].username} extra={<Material balance={balance} side={bottom} />} />
      </div>
      <aside className="flex w-full max-w-sm flex-col gap-3 lg:w-80">
        <div className="flex items-center gap-2">
          <span className="chip capitalize">{v.kind === 'friendly' ? 'Friendly' : v.kind}</span>
          <span className="chip">{g.color ? `You play ${g.color}` : 'Watching'}</span>
          {live && v.watchers > 0 && (
            <span className="chip ml-auto tabular-nums" title="People watching" aria-label={`${v.watchers} watching`}>
              <Eye className="size-3.5" aria-hidden /> {v.watchers}
            </span>
          )}
        </div>
        {g.conn !== 'online' && <p role="status" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{g.color ? 'Reconnecting… your clock keeps running.' : 'Reconnecting…'}</p>}

        <div className={`card p-4 transition-all duration-500 ${myTurn ? 'spotlight border-accent/40' : ''}`}>
          {live ? (
            <p className="text-xl font-semibold" role="status">{myTurn ? 'Your move.' : g.color ? "Opponent's move." : `${v.clock.active === 'white' ? 'White' : 'Black'} to move.`}</p>
          ) : v.status === 'scheduled' ? (
            <p className="text-xl font-semibold">Starts soon.</p>
          ) : (
            <p className="text-xl font-semibold" role="status">{resultText(v)}</p>
          )}
          {v.disconnected && !meAway && (
            <p className="mt-2 text-sm text-amber-700">
              {v[v.disconnected.color].username} disconnected. Forfeit in <Countdown deadline={v.disconnected.deadline} skew={g.skew} />s.
            </p>
          )}
          {moveError && <p className="mt-2 text-sm text-rose-700">{moveError}</p>}
          {(v.status === 'completed' || v.status === 'aborted') && (g.color || s.me?.role === 'admin') && (
            <Link to={`/games/${v.id}/review`} className={`${btnPrimary} reveal mt-4 w-full`}><Cpu className="size-4" aria-hidden /> Review with Stockfish</Link>
          )}
        </div>

        {g.color && (v.status === 'completed' || v.status === 'aborted') && <NextGame after={v.id} token={s.token} me={s.me?.username} />}

        {live && theirOffer && (
          <div className="reveal rounded-2xl border border-brass/40 bg-brass/10 p-4" role="alert">
            <p className="font-semibold">{v[v.drawOffer!].username} offers a draw.</p>
            {v.kind === 'armageddon' && <p className="mt-1 text-xs text-ink-soft">A draw means Black wins the match.</p>}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button className={btnPrimary} onClick={() => void draw(() => g.respondDraw(true))}>Accept draw</button>
              <button className={btn} onClick={() => void draw(() => g.respondDraw(false))}>Decline</button>
            </div>
          </div>
        )}
        {!g.color && live && v.drawOffer && <p className="text-sm text-muted">{v[v.drawOffer].username} has offered a draw.</p>}

        {g.color && live && (
          <div className="grid grid-cols-2 gap-2">
            {!theirOffer && (
              <button key={pulse.key} className={`${btn} ${pulse.className}`} disabled={myOffer}
                onClick={() => {
                  // Show the offer at once; undo it if the server says no.
                  setOffered(true);
                  pulse.pulse();
                  void draw(() => g.offerDraw()).finally(() => setOffered(false));
                }}>
                <SwapIcon on={myOffer} a={<Handshake className="size-4" />} b={<Check className="size-4" />} />
                {myOffer ? 'Draw offered' : 'Offer draw'}
              </button>
            )}
            {/* Expand the same element: the resign button grows into the confirmation. */}
            <div className={`grid transition-all duration-500 ease-(--ease-out-expo) ${theirOffer ? 'col-span-2' : ''} ${confirmResign ? 'col-span-2 grid-cols-2 gap-2' : 'grid-cols-1'}`}>
              {confirmResign ? (
                <>
                  <button className={`${btnDanger} reveal`} onClick={() => { setConfirmResign(false); void g.resign(); }}>Confirm resign</button>
                  <button className={`${btn} reveal`} onClick={() => setConfirmResign(false)}>Keep playing</button>
                </>
              ) : (
                <button className={btn} onClick={() => setConfirmResign(true)}><Flag className="size-4" />Resign</button>
              )}
            </div>
          </div>
        )}

        {rows.length > 0 && (
          <ol ref={movesRef} className="card max-h-96 list-decimal overflow-y-auto py-3 pl-10 pr-3 font-mono text-sm marker:text-muted">
            {rows.map((r, i) => <li key={i} className="whitespace-pre py-0.5">{r}</li>)}
          </ol>
        )}
        <ChatPanel messages={g.chat} onSend={g.sendChat} color={g.color} live={live} signedIn={s.signedIn} meId={s.me?.id} />
      </aside>
    </div>
  );
}
