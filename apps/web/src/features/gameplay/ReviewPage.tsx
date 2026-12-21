import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import type { Config } from 'chessground/config';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Game } from '@ct/chess-engine';
import type { Color, GameReview, GameView, MoveKind, ReviewedMove } from '@ct/shared-types';
import { ArrowLeft, BookOpen, Check, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Cpu, NotebookPen, Save, Star, ThumbsUp } from 'lucide-react';
import { api, errorText } from '../../lib/api.ts';
import { btn, btnPrimary, input } from '../../components/ui.ts';
import { SwapIcon, usePulse, useRubberBand } from '../../components/motion.tsx';
import { useSession } from '../authentication/auth.tsx';
import { Board } from './Board.tsx';
import { Material, materialBalance } from './Material.tsx';

/**
 * Labels in order from best to worst. `glyph` is the mark in the move list and
 * on the board badge (an icon where there's no chess glyph), `badge` its colour,
 * `phrase` finishes "Nf3 …", and `explain` is shown under the move.
 */
const KIND: Record<MoveKind, { glyph: string; label: string; phrase: string; tone: string; dot: string; badge: string; explain: string }> = {
  book: { glyph: '', label: 'Book', phrase: 'is a book move', tone: 'text-[#8a6a3d]', dot: '#c4a174', badge: '#a7834f', explain: 'Known opening theory.' },
  brilliant: { glyph: '!!', label: 'Brilliant', phrase: 'is brilliant', tone: 'text-teal-700', dot: '#2dd4bf', badge: '#14a89a', explain: 'A sound sacrifice: it gives up material and is still one of the best moves.' },
  great: { glyph: '!', label: 'Great move', phrase: 'is a great move', tone: 'text-blue-700', dot: '#60a5fa', badge: '#3b7dd8', explain: 'The only good move here. Everything else was clearly worse.' },
  best: { glyph: '★', label: 'Best move', phrase: 'is best', tone: 'text-emerald-700', dot: '#34d399', badge: '#2e9a5c', explain: "The engine's top choice." },
  excellent: { glyph: '', label: 'Excellent', phrase: 'is excellent', tone: 'text-emerald-700', dot: '#6ee7b7', badge: '#5bb37a', explain: 'Almost as good as the best move.' },
  good: { glyph: '', label: 'Good move', phrase: 'is good', tone: 'text-ink-soft', dot: '#a1a1aa', badge: '#8c9a86', explain: 'A reasonable move that gives up a little.' },
  inaccuracy: { glyph: '?!', label: 'Inaccuracy', phrase: 'is an inaccuracy', tone: 'text-sky-700', dot: '#7dd3fc', badge: '#e0a82e', explain: 'A better move was available.' },
  mistake: { glyph: '?', label: 'Mistake', phrase: 'is a mistake', tone: 'text-amber-700', dot: '#fcd34d', badge: '#e5782a', explain: 'This noticeably worsened the position.' },
  miss: { glyph: '✕', label: 'Miss', phrase: 'is a miss', tone: 'text-orange-700', dot: '#fdba74', badge: '#d9573b', explain: "The opponent had just made an error, and this didn't take advantage of it." },
  blunder: { glyph: '??', label: 'Blunder', phrase: 'is a blunder', tone: 'text-rose-700', dot: '#fb7185', badge: '#c9302c', explain: 'A serious error that throws away a large part of the position.' },
};

/** The round mark for a kind of move: its glyph, or an icon where it has none. */
export function KindBadge({ kind, className = 'size-5' }: { kind: MoveKind; className?: string }) {
  const k = KIND[kind];
  const icon = 'size-[62%]';
  return (
    <span className={`inline-grid shrink-0 place-items-center rounded-full font-sans font-bold leading-none text-white shadow-[0_1px_2px_rgb(0_0_0/0.35)] ring-2 ring-white/90 ${className}`} style={{ background: k.badge }} aria-hidden>
      {kind === 'book' ? <BookOpen className={icon} strokeWidth={2.5} />
        : kind === 'excellent' ? <ThumbsUp className={icon} strokeWidth={2.5} />
        : kind === 'good' ? <Check className={icon} strokeWidth={3} />
        : kind === 'best' ? <Star className={icon} fill="currentColor" strokeWidth={0} />
        : <span className="text-[0.62em] tracking-tighter">{k.glyph}</span>}
    </span>
  );
}

const GOOD_KINDS: MoveKind[] = ['book', 'brilliant', 'great', 'best', 'excellent'];

/** "+1.2", "−0.4", "M3" (mate in 3), "#" (checkmate on the board). White's point of view. */
export function formatEval(cp: number) {
  if (Math.abs(cp) >= 9000) {
    const n = Math.round((10_000 - Math.abs(cp)) / 10);
    return n === 0 ? '#' : `${cp > 0 ? '' : '−'}M${n}`;
  }
  const p = cp / 100;
  return `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(1)}`;
}

const winPercent = (cp: number) => {
  const c = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
};

const moveLabel = (ply: number) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '…'}`;

export function ReviewPage() {
  const { id = '' } = useParams();
  const s = useSession();
  const [view, setView] = useState<GameView | null>(null);
  const [color, setColor] = useState<Color | null>(null);
  const [review, setReview] = useState<GameReview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const [arrows, setArrows] = useState(true);
  const asked = useRef(false);

  // The game itself.
  useEffect(() => {
    api<{ view: GameView; color: Color | null }>(`/api/games/${id}`, { token: s.token })
      .then((r) => {
        setView(r.view);
        setColor(r.color);
        setCursor(r.view.moves.length);
      })
      .catch((e) => setError(errorText(e)));
  }, [id, s.token]);

  // The review: ask for one if there isn't any, then poll while it's being made.
  const load = useCallback(async () => {
    try {
      let r = await api<GameReview>(`/api/games/${id}/review`, { token: s.token });
      if ((r.status === 'none' || r.status === 'failed') && !asked.current) {
        asked.current = true;
        r = await api<GameReview>(`/api/games/${id}/review`, { method: 'POST', token: s.token });
      }
      setReview(r);
      return r.status;
    } catch (e) {
      setError(errorText(e));
      return 'failed';
    }
  }, [id, s.token]);
  useEffect(() => {
    if (!s.signedIn) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const status = await load();
      // Keep polling until it's done (a request racing the first ask can still say "none").
      if (!stop && (status === 'pending' || (status === 'none' && asked.current))) timer = setTimeout(tick, 1500);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [load, s.signedIn]);

  const total = view?.moves.length ?? 0;
  const go = useCallback((n: number) => setCursor(Math.max(0, Math.min(total, n))), [total]);

  // Arrow keys step through the game (except while typing a note).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('textarea, input')) return;
      if (e.key === 'ArrowLeft') go(cursor - 1);
      else if (e.key === 'ArrowRight') go(cursor + 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(total);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cursor, total, go]);

  const fens = useMemo(() => {
    if (!view) return [];
    const g = new Game(view.startingFen);
    const out = [{ fen: g.fen, check: g.inCheck, turn: g.turn }];
    for (const m of view.moves) {
      g.moveUci(m);
      out.push({ fen: g.fen, check: g.inCheck, turn: g.turn });
    }
    return out;
  }, [view]);

  const moves = review?.moves ?? null;
  const last: ReviewedMove | undefined = moves?.[cursor - 1];

  const config = useMemo<Config>(() => {
    const at = fens[cursor];
    if (!view || !at) return {};
    const lastUci = view.moves[cursor - 1];
    const shapes: DrawShape[] = [];
    if (arrows && last && !GOOD_KINDS.includes(last.kind) && last.best) {
      // What should have been played instead of the last move.
      shapes.push({ orig: last.best.slice(0, 2) as Key, dest: last.best.slice(2, 4) as Key, brush: 'green' });
    }
    return {
      fen: at.fen,
      orientation: color ?? 'white',
      turnColor: at.turn,
      check: at.check ? at.turn : false,
      lastMove: lastUci ? ([lastUci.slice(0, 2), lastUci.slice(2, 4)] as Key[]) : undefined,
      viewOnly: true,
      highlight: { lastMove: true, check: true, custom: last ? new Map([[last.uci.slice(2, 4) as Key, `kind-${last.kind}`]]) : undefined },
      animation: { enabled: true, duration: 180 },
      drawable: { enabled: false, visible: true, autoShapes: shapes },
    };
  }, [fens, cursor, view, color, arrows, last]);

  if (!s.signedIn) return <p className="py-16 text-center text-muted">Sign in to review your games.</p>;
  if (error) return <p className="py-16 text-center text-rose-700">{error}</p>;
  if (!view) return <div className="mx-auto aspect-square w-[min(92vw,560px)] animate-pulse rounded-xl bg-ink/[0.03]" />;
  if (view.status === 'in_progress' || view.status === 'scheduled') {
    return <p className="py-16 text-center text-muted">This game isn't over yet. <Link className="text-accent underline" to={`/games/${id}`}>Open it</Link></p>;
  }

  // Evaluation shown on the bar: after the current move, or the start.
  const evalNow = cursor === 0 ? (moves?.[0]?.before ?? 0) : (last?.after ?? 0);
  const whiteShare = winPercent(evalNow);
  const flip = color === 'black';

  return (
    <div className="flex flex-wrap items-start justify-center gap-6">
      <div className="flex w-[min(92vw,600px,calc(100dvh-14rem))] min-w-72 flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <Link to={`/games/${id}`} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" aria-hidden /> Back to game</Link>
          <p className="truncate text-sm font-medium">{view.white.username} <span className="text-muted">vs</span> {view.black.username}</p>
        </div>
        <div className="flex gap-2">
          {/* Evaluation bar: White's share of the winning chances. */}
          <div
            role="meter" aria-label="Evaluation" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(whiteShare)} aria-valuetext={formatEval(evalNow)}
            className={`relative w-3 shrink-0 overflow-hidden rounded-full bg-zinc-900 ring-1 ring-line ${flip ? 'rotate-180' : ''}`}
          >
            <div className="absolute inset-x-0 bottom-0 bg-zinc-100 transition-[height] duration-500 ease-(--ease-out-expo)" style={{ height: `${moves ? whiteShare : 50}%` }} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Material balance={materialBalance(fens[cursor]?.fen ?? view.startingFen)} side={flip ? 'white' : 'black'} className="px-1" />
            <div className="relative">
              <Board config={config} />
              {last && <SquareMark key={cursor} uci={last.uci} kind={last.kind} flip={flip} />}
            </div>
            <Material balance={materialBalance(fens[cursor]?.fen ?? view.startingFen)} side={flip ? 'black' : 'white'} className="px-1" />
          </div>
        </div>
        <div className="grid grid-cols-4 gap-2">
          <button className={btn} aria-label="First position" onClick={() => go(0)} disabled={cursor === 0}><ChevronFirst className="size-5" /></button>
          <button className={btn} aria-label="Previous move" onClick={() => go(cursor - 1)} disabled={cursor === 0}><ChevronLeft className="size-5" /></button>
          <button className={btn} aria-label="Next move" onClick={() => go(cursor + 1)} disabled={cursor === total}><ChevronRight className="size-5" /></button>
          <button className={btn} aria-label="Last position" onClick={() => go(total)} disabled={cursor === total}><ChevronLast className="size-5" /></button>
        </div>
        {moves && <EvalGraph moves={moves} cursor={cursor} onPick={go} />}
      </div>

      <aside className="flex w-full max-w-sm flex-col gap-3 lg:w-80">
        {!moves ? <Progress review={review} onRetry={() => { asked.current = false; void load(); }} /> : (
          <>
            <Summary review={review!} view={view} />
            <div className="card p-4" aria-live="polite">
              {last ? (
                <>
                  <p className={`flex items-center gap-2 text-lg font-semibold ${KIND[last.kind].tone}`}>
                    <KindBadge kind={last.kind} className="size-7 text-lg" />
                    <span>{last.san} {KIND[last.kind].phrase}</span>
                    <span className="ml-auto font-mono text-sm font-normal text-muted">{formatEval(last.after)}</span>
                  </p>
                  <p className="mt-1 text-xs text-muted">{moveLabel(last.ply)} {last.san}</p>
                  <p className="mt-1 text-sm text-ink-soft">
                    {KIND[last.kind].explain}
                    {last.kind === 'book' && review?.opening && <> <b>{review.opening.name}</b> ({review.opening.eco}).</>}
                    {!['book', 'brilliant', 'great', 'best'].includes(last.kind) && last.bestSan && <> Best was <b className="text-emerald-700">{last.bestSan}</b> ({formatEval(last.before)}).</>}
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted">Starting position. Use ← → to step through the game.</p>
              )}
              <label className="mt-3 flex items-center gap-2 text-sm text-ink-soft">
                <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={arrows} onChange={(e) => setArrows(e.target.checked)} />
                Show best-move arrows
              </label>
            </div>
          </>
        )}
        <NoteBox key={cursor} gameId={id} ply={cursor} initial={review?.notes[cursor] ?? ''} onSaved={(text) => setReview((r) => r && ({ ...r, notes: { ...r.notes, [cursor]: text } }))} />
        <MoveList san={view.san} moves={moves} cursor={cursor} notes={review?.notes ?? {}} onPick={go} />
      </aside>
    </div>
  );
}

function Progress({ review, onRetry }: { review: GameReview | null; onRetry: () => void }) {
  if (review?.status === 'failed') {
    return (
      <div className="card p-4">
        <p className="text-rose-700">The engine couldn't finish this review.</p>
        <button className={`${btn} mt-3`} onClick={onRetry}>Try again</button>
      </div>
    );
  }
  const pct = review && review.total ? Math.round((review.progress / review.total) * 100) : 0;
  return (
    <div className="card p-4" role="status">
      <p className="flex items-center gap-2 font-semibold"><Cpu className="size-4 animate-pulse text-accent" aria-hidden /> Stockfish is analysing…</p>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-ink/[0.06]">
        <div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${Math.max(4, pct)}%` }} />
      </div>
      <p className="mt-2 text-xs text-muted">{review?.progress ?? 0} of {review?.total ?? '…'} positions. You can step through the moves and write notes meanwhile.</p>
    </div>
  );
}

function Summary({ review, view }: { review: GameReview; view: GameView }) {
  return (
    <div className="card p-0">
    {review.opening && (
      <p className="border-b border-line px-4 py-2.5 text-sm"><BookOpen className="mr-1.5 inline size-4 align-[-3px] text-[#a7834f]" aria-hidden />{review.opening.name} <span className="text-muted">({review.opening.eco})</span></p>
    )}
    <div className="grid grid-cols-2 divide-x divide-line">
      {(['white', 'black'] as Color[]).map((c) => {
        const r = review.sides![c];
        return (
          <div key={c} className="p-4">
            <p className="flex items-center gap-1.5 truncate text-sm text-muted">
              <span className={`size-2.5 rounded-full ring-1 ring-ink/20 ${c === 'white' ? 'bg-zinc-100' : 'bg-zinc-900'}`} />{view[c].username}
            </p>
            <p className="mt-1 text-3xl font-semibold tabular-nums">{Math.round(r.accuracy)}<span className="text-base text-muted">%</span></p>
            <p className="text-xs text-muted">accuracy</p>
            <ul className="mt-2 space-y-0.5 text-xs">
              {(Object.keys(KIND) as MoveKind[]).map((k) => {
                const n = r.counts?.[k] ?? 0;
                return (
                  <li key={k} className={`flex items-center justify-between gap-2 ${n ? KIND[k].tone : 'text-muted/60'}`}>
                    <span className="flex items-center gap-1.5"><KindBadge kind={k} className={`size-4 text-[11px] ring-1 ${n ? '' : 'opacity-40'}`} />{KIND[k].label}</span>
                    <span className="tabular-nums">{n}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
    </div>
  );
}

/** The badge in the corner of the square the piece moved to (the square itself is tinted by the board). */
function SquareMark({ uci, kind, flip }: { uci: string; kind: MoveKind; flip: boolean }) {
  const file = uci.charCodeAt(2) - 97;
  const rank = Number(uci[3]);
  const col = flip ? 7 - file : file;
  const row = flip ? rank - 1 : 8 - rank;
  return (
    <div className="pointer-events-none absolute inset-0 z-[3]" aria-hidden>
      <div className="square-mark absolute" style={{ left: `${(col + 1) * 12.5}%`, top: `${row * 12.5}%`, width: '5.6%', minWidth: 18, translate: '-62% -38%' }}>
        <KindBadge kind={kind} className="aspect-square w-full text-[clamp(11px,2.6vw,17px)]" />
      </div>
    </div>
  );
}

function NoteBox({ gameId, ply, initial, onSaved }: { gameId: string; ply: number; initial: string; onSaved: (t: string) => void }) {
  const s = useSession();
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pulse = usePulse();
  useEffect(() => {
    setText(initial);
    setSaved(initial);
  }, [initial]);
  const dirty = text.trim() !== saved.trim();

  async function save() {
    if (!dirty) return;
    setBusy(true);
    setErr(null);
    const value = text.trim();
    // Optimistic: treat it as saved right away, undo on failure.
    const before = saved;
    setSaved(value);
    try {
      await api(`/api/games/${gameId}/notes/${ply}`, { method: 'PUT', token: s.token, body: { text: value } });
      onSaved(value);
      pulse.pulse();
    } catch (e) {
      setSaved(before);
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-4">
      <label className="flex flex-col gap-2 text-sm text-ink-soft">
        <span className="flex items-center gap-1.5"><NotebookPen className="size-4" aria-hidden /> {ply === 0 ? 'Notes on the whole game' : `Your note on ${moveLabel(ply)}`}</span>
        <textarea className={input} rows={3} maxLength={2000} value={text} placeholder="Only you can see your notes." onChange={(e) => setText(e.target.value)} onBlur={() => void save()} />
      </label>
      <div className="mt-2 flex items-center gap-3">
        <button key={pulse.key} className={`${dirty ? btnPrimary : btn} ${pulse.className}`} disabled={busy || !dirty} onClick={() => void save()}>
          <SwapIcon on={!dirty && !!saved} a={<Save className="size-4" />} b={<Check className="size-4" />} />
          {dirty ? 'Save note' : saved ? 'Saved' : 'Save note'}
        </button>
        {err && <p role="alert" className="text-sm text-rose-700">{err}</p>}
      </div>
    </div>
  );
}

function MoveList({ san, moves, cursor, notes, onPick }: { san: string[]; moves: ReviewedMove[] | null; cursor: number; notes: Record<number, string>; onPick: (n: number) => void }) {
  const rubber = useRubberBand<HTMLDivElement>();
  const list = useRef<HTMLDivElement | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    list.current = el;
    rubber(el);
  }, [rubber]);
  const active = useRef<HTMLButtonElement | null>(null);
  // Keep the current move in view by scrolling the list only. (scrollIntoView
  // would also scroll the page, which made the board jump on every step.)
  useEffect(() => {
    const box = list.current;
    const el = active.current;
    if (!box || !el) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < b.top) box.scrollTop -= b.top - r.top + 4;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 4;
  }, [cursor]);
  const cell = (i: number) => {
    if (i >= san.length) return <span />;
    const m = moves?.[i];
    const ply = i + 1;
    return (
      <button
        ref={ply === cursor ? active : undefined}
        aria-current={ply === cursor ? 'step' : undefined}
        onClick={() => onPick(ply)}
        className={`flex items-center gap-1 rounded-lg px-2 py-1 text-left font-mono text-sm transition hover:bg-ink/[0.06] ${ply === cursor ? 'bg-accent/10 text-ink ring-1 ring-accent/40' : ''}`}
      >
        {san[i]}
        {m && m.kind === 'book' ? <BookOpen className="size-3.5 text-[#a7834f]" aria-label="Book" />
          : m && <span className={KIND[m.kind].tone} title={KIND[m.kind].label}>{m.kind === 'best' ? '' : KIND[m.kind].glyph}</span>}
        {notes[ply] && <span className="ml-auto size-1.5 rounded-full bg-accent" title="You have a note here" />}
      </button>
    );
  };
  const rows = [];
  for (let i = 0; i < san.length; i += 2) {
    rows.push(
      <div key={i} className="grid grid-cols-[2.25rem_1fr_1fr] items-center gap-1">
        <span className="text-right font-mono text-xs text-muted">{i / 2 + 1}.</span>
        {cell(i)}
        {cell(i + 1)}
      </div>,
    );
  }
  return (
    <div ref={ref} className="card max-h-80 overflow-y-auto p-2" aria-label="Moves">
      {rows.length ? rows : <p className="p-2 text-sm text-muted">No moves were played.</p>}
    </div>
  );
}

/** Winning chances over the game; dots mark mistakes. Click to jump. */
function EvalGraph({ moves, cursor, onPick }: { moves: ReviewedMove[]; cursor: number; onPick: (n: number) => void }) {
  const W = 600;
  const H = 72;
  const pts = [moves[0]?.before ?? 0, ...moves.map((m) => m.after)].map((cp, i) => ({
    x: moves.length ? (i / moves.length) * W : 0,
    y: H - (winPercent(cp) / 100) * H,
  }));
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = `${line} L${W},${H} L0,${H} Z`;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Evaluation over the game"
      className="h-18 w-full cursor-pointer overflow-visible rounded-xl bg-zinc-900 ring-1 ring-line"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onPick(Math.round(((e.clientX - r.left) / r.width) * moves.length));
      }}
    >
      <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="rgb(255 255 255 / 0.15)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
      <path d={area} fill="rgb(245 240 230 / 0.9)" />
      <path d={line} fill="none" stroke="var(--color-brass)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      {pts[cursor] && <line x1={pts[cursor].x} x2={pts[cursor].x} y1={0} y2={H} stroke="var(--color-brass)" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
      {moves.map((m, i) =>
        m.kind === 'mistake' || m.kind === 'blunder' || m.kind === 'inaccuracy' || m.kind === 'miss' || m.kind === 'brilliant' || m.kind === 'great' ? (
          <circle key={i} cx={pts[i + 1].x} cy={pts[i + 1].y} r={m.kind === 'blunder' ? 4 : 3} fill={KIND[m.kind].dot} stroke="#0a0a16" strokeWidth={1} vectorEffect="non-scaling-stroke">
            <title>{`${moveLabel(m.ply)} ${m.san}: ${KIND[m.kind].label}`}</title>
          </circle>
        ) : null,
      )}
    </svg>
  );
}
