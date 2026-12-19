import { useEffect, useState } from 'react';
import type { Color, GameView } from '@ct/shared-types';

function fmt(ms: number) {
  const total = Math.max(0, ms);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const tenths = Math.floor((total % 1000) / 100);
  return total < 10_000 ? `${m}:${String(s).padStart(2, '0')}.${tenths}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** Remaining time for one side, drawn from the server's clock values. */
export function Clock({ view, side, skew, label }: { view: GameView; side: Color; skew: number; label: string }) {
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
    <div className={`flex items-center justify-between rounded-md px-4 py-2 ${running ? (low ? 'bg-red-600 text-white' : 'bg-amber-500 text-stone-900') : 'bg-stone-800'}`}>
      <span className="truncate font-medium">{label}</span>
      <span className="font-mono text-2xl tabular-nums" aria-label={`${side} clock`}>{fmt(ms)}</span>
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
