import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import type { Config } from 'chessground/config';
import type { Key } from 'chessground/types';
import { Game, type Promo } from '@ct/chess-engine';
import type { GameView } from '@ct/shared-types';
import { Check, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Cpu, Eye, Flag, Handshake, FlipVertical2, Vibrate, VibrateOff } from 'lucide-react';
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
import { buzzEnd, buzzMove, buzzStart, canVibrate, hapticsOn, setHapticsOn } from './haptics.ts';
import { TERMINATION, loserOf, outcomeFor } from './outcome.ts';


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

  // Looking back through the moves (view only). null = following the live position.
  const [ply, setPly] = useState<number | null>(null);
  const [haptics, setHaptics] = useState(hapticsOn);
  const history = useMemo(() => {
    if (!g.view) return [];
    const game = new Game(g.view.startingFen);
    const out = [{ fen: game.fen, check: game.inCheck ? game.turn : (false as const) }];
    for (const m of g.view.moves) {
      game.moveUci(m);
      out.push({ fen: game.fen, check: game.inCheck ? game.turn : (false as const) });
    }
    return out;
  }, [g.view]);
  const total = g.view?.moves.length ?? 0;
  const shown = ply === null ? total : Math.min(ply, total);
  const browsing = shown < total;
  const go = (n: number) => {
    const next = Math.max(0, Math.min(total, n));
    setPly(next >= total ? null : next);
  };

  // A soft vibration for every new move (yours, your opponent's, or the game you're watching).
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!g.view) return;
    if (seen.current !== null && total > seen.current) buzzMove(g.view.san[total - 1]);
    seen.current = total;
  }, [g.view, total]);

  // The start of the game gets a vibration, and so does the end of a game you had open.
  const lastStatus = useRef<string | null>(null);
  useEffect(() => {
    const status = g.view?.status ?? null;
    if (status === 'in_progress' && lastStatus.current === 'scheduled') buzzStart();
    if (g.view && lastStatus.current === 'in_progress' && status === 'completed') {
      const o = outcomeFor(g.view, g.color ?? null);
      setPly(null);
      // Not cleared on re-render: the view updates again within moments.
      setTimeout(() => buzzEnd(o.outcome), 250);
    }
    lastStatus.current = status;
  }, [g.view, g.color]);

  // Arrow keys step through the moves; Home/End jump to the start or the live position.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, [contenteditable="true"]')) return;
      if (e.key === 'ArrowLeft') go(shown - 1);
      else if (e.key === 'ArrowRight') go(shown + 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(total);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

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

  // People watching can turn the board round; players always see their own colour at the bottom.
  const [turned, setTurned] = useState(false);
  const side: 'white' | 'black' = g.color ?? (turned ? 'black' : 'white');

  const config = useMemo<Config>(() => {
    if (!v || !local) return {};
    if (browsing) {
      // An earlier position, to look at only: nothing can be moved.
      const at = v.moves[shown - 1];
      return {
        fen: history[shown].fen,
        orientation: side,
        check: history[shown].check,
        lastMove: at ? ([at.slice(0, 2), at.slice(2, 4)] as Key[]) : undefined,
        viewOnly: true,
        highlight: { lastMove: true, check: true },
        animation: { enabled: true, duration: 120 },
      };
    }
    const last = v.moves.at(-1);
    return {
      fen: local.fen,
      orientation: side,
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
  }, [v, local, g.color, myTurn, g.rev, browsing, shown, history, side]);

  if (g.error) {
    return <p className="py-16 text-center text-rose-700">{g.error === 'You are not playing in this game' && !s.signedIn ? 'Sign in to open this game.' : g.error}</p>;
  }
  if (!v || !local) return <div className="mx-auto aspect-square w-[min(92vw,600px,calc(100dvh-15rem))] min-w-72 animate-pulse rounded-xl bg-ink/[0.03]" />;

  const flip = side === 'black';
  const top = flip ? 'white' : 'black';
  const bottom = flip ? 'black' : 'white';
  const rows: number[] = [];
  for (let i = 0; i < v.san.length; i += 2) rows.push(i);
  const meAway = v.disconnected && v.disconnected.color === g.color;
  const balance = materialBalance(history[shown]?.fen ?? v.fen);

  const myOffer = v.drawOffer === g.color || offered;
  const theirOffer = !!g.color && !!v.drawOffer && v.drawOffer !== g.color;
  const live = v.status === 'in_progress';

  return (
    <div className="flex flex-wrap items-start justify-center gap-6">
      <div className="flex w-[min(92vw,600px,calc(100dvh-15rem))] min-w-72 flex-col gap-3">
        <Clock view={v} side={top} skew={g.skew} label={v[top].username} extra={<Material balance={balance} side={top} />} />
        {/* At the end, the loser's king tips over (only on the final position). */}
        <div className="relative" data-fallen={(!browsing && loserOf(v)) || undefined}>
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
        {/* Look back through the game; it never changes the game itself. */}
        <div className="flex items-center gap-1.5" aria-label="Move through the game">
          <button className={`${btn} h-10 w-10 shrink-0 px-0 [&_svg]:shrink-0`} onClick={() => go(0)} disabled={shown === 0} aria-label="First move"><ChevronFirst className="size-4" /></button>
          <button className={`${btn} h-10 w-10 shrink-0 px-0 [&_svg]:shrink-0`} onClick={() => go(shown - 1)} disabled={shown === 0} aria-label="Previous move"><ChevronLeft className="size-4" /></button>
          <button className={`${btn} h-10 w-10 shrink-0 px-0 [&_svg]:shrink-0`} onClick={() => go(shown + 1)} disabled={!browsing} aria-label="Next move"><ChevronRight className="size-4" /></button>
          <button className={`${btn} h-10 w-10 shrink-0 px-0 [&_svg]:shrink-0`} onClick={() => go(total)} disabled={!browsing} aria-label="Latest move"><ChevronLast className="size-4" /></button>
          {!g.color && (
            <button className={`${btn} h-10 w-10 shrink-0 px-0 [&_svg]:shrink-0`} onClick={() => setTurned((t) => !t)} aria-label="Flip board" aria-pressed={turned} title="Flip board"><FlipVertical2 className="size-4" /></button>
          )}
          {browsing ? (
            <button className={`${btnPrimary} ml-auto h-10 whitespace-nowrap px-3 text-sm`} onClick={() => go(total)}>
              {live ? 'Back to live' : 'Final position'}
            </button>
          ) : (
            <span className="ml-auto" />
          )}
          {canVibrate() && (
            <button className={`${btn} h-10 w-10 shrink-0 px-0 [&_svg]:shrink-0`} aria-label={haptics ? 'Turn move vibrations off' : 'Turn move vibrations on'} aria-pressed={haptics}
              onClick={() => { setHapticsOn(!haptics); setHaptics(!haptics); }}>
              {haptics ? <Vibrate className="size-4" /> : <VibrateOff className="size-4" />}
            </button>
          )}
        </div>
        {browsing && <p role="status" className="-mt-1 text-sm text-muted">Looking at move {shown} of {total}{live ? '. The game carries on; your clock keeps running.' : '.'}</p>}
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
            {rows.map((i) => (
              <li key={i} className="py-0.5">
                {[i, i + 1].filter((k) => k < v.san.length).map((k) => (
                  <button key={k} onClick={() => go(k + 1)} aria-current={shown === k + 1 ? 'step' : undefined}
                    className={`mr-2 rounded px-1.5 py-0.5 ${shown === k + 1 ? 'bg-ink text-paper' : 'hover:bg-ink/[0.06]'}`}>
                    {v.san[k]}
                  </button>
                ))}
              </li>
            ))}
          </ol>
        )}
        <ChatPanel messages={g.chat} onSend={g.sendChat} color={g.color} live={live} signedIn={s.signedIn} meId={s.me?.id} />
      </aside>
    </div>
  );
}
