import { useEffect, useState, type ReactNode } from 'react';
import type { Color, GameView } from '@ct/shared-types';

function fmt(ms: number) {
  const total = Math.max(0, ms);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const tenths = Math.floor((total % 1000) / 100);
  return total < 10_000 ? `${m}:${String(s).padStart(2, '0')}.${tenths}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** Remaining time for one side, drawn from the server's clock values. */
export function Clock({ view, side, skew, label, extra }: { view: GameView; side: Color; skew: number; label: string; extra?: ReactNode }) {
  const [now, setNow] = useState(() => Date.now());
  const running = view.clock.runningSince !== null && view.clock.active === side && view.status === 'in_progress';
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, [running]);
  const base = side === 'white' ? view.clock.whiteMs : view.clock.blackMs;
  const ms = running ? base - (now + skew - view.clock.runningSince!) : base;
  const low = ms < 30_000;
  return (
    <div className={`flex items-center justify-between rounded-2xl px-4 py-2.5 transition-all duration-500 ease-(--ease-out-expo) ${
      running
        ? low
          ? 'bg-rose-700 text-ink'
          : 'bg-ink text-paper'
        : 'border border-line bg-ink/[0.03] text-ink-soft opacity-80'
    }`}>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-medium">{label}</span>
        {extra}
      </span>
      <span className="font-mono text-3xl font-semibold tabular-nums tracking-tight" aria-label={`${side} clock`}>{fmt(ms)}</span>
    </div>
  );
}

/** Seconds left in a disconnection window. */
export function Countdown({ deadline, skew }: { deadline: number; skew: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  return <>{Math.max(0, Math.ceil((deadline - (now + skew)) / 1000))}</>;
}
