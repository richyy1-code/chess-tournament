import { useCallback, useRef, useState, type ReactNode } from 'react';

/** Pulse to confirm: call `pulse()` after a successful action and spread `className`. */
export function usePulse() {
  const [n, setN] = useState(0);
  const pulse = useCallback(() => setN((x) => x + 1), []);
  return { pulse, className: n ? 'pulse-confirm' : '', key: n };
}

/** Crossfade between two icons with a blur. */
export function SwapIcon({ on, a, b, className = '' }: { on: boolean; a: ReactNode; b: ReactNode; className?: string }) {
  return (
    <span className={`swap-icon relative inline-grid place-items-center ${className}`} aria-hidden>
      <span data-on={!on} className="col-start-1 row-start-1">{a}</span>
      <span data-on={on} className="col-start-1 row-start-1">{b}</span>
    </span>
  );
}

/** Rubber band past the edge: a scroll area stretches when pulled beyond its end, then springs back. Returns a callback ref. */
export function useRubberBand<T extends HTMLElement>() {
  const cleanup = useRef<(() => void) | null>(null);
  return useCallback((el: T | null) => {
    cleanup.current?.();
    cleanup.current = null;
    if (!el) return;
    let offset = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const release = () => {
      offset = 0;
      el.style.transition = 'transform 450ms cubic-bezier(0.34, 1.56, 0.64, 1)';
      el.style.transform = '';
    };
    const onWheel = (e: WheelEvent) => {
      const atTop = el.scrollTop <= 0 && e.deltaY < 0;
      const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && e.deltaY > 0;
      if (!atTop && !atEnd) return;
      // Resistance grows the further it is pulled.
      offset = Math.max(-40, Math.min(40, offset - e.deltaY * 0.15 * (1 - Math.abs(offset) / 48)));
      el.style.transition = 'none';
      el.style.transform = `translateY(${offset}px)`;
      clearTimeout(timer);
      timer = setTimeout(release, 120);
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    cleanup.current = () => {
      el.removeEventListener('wheel', onWheel);
      clearTimeout(timer);
    };
  }, []);
}
