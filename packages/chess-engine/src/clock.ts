import type { Color } from '@ct/shared-types';

/**
 * The authoritative clock (spec §5): remaining time per side, the side to
 * move and when the current side's time started running. Browsers only
 * draw a countdown from these values; they never report time.
 */
export interface ClockState {
  whiteMs: number;
  blackMs: number;
  active: Color;
  /** Epoch ms when the active side's clock started, or null if not running. */
  runningSince: number | null;
}

export function startClock(initialMs: { white: number; black: number }, now: number): ClockState {
  return { whiteMs: initialMs.white, blackMs: initialMs.black, active: 'white', runningSince: now };
}

/** Remaining time for each side at `now` (never negative). */
export function remaining(c: ClockState, now: number): { white: number; black: number } {
  const elapsed = c.runningSince === null ? 0 : Math.max(0, now - c.runningSince);
  return {
    white: Math.max(0, c.whiteMs - (c.active === 'white' ? elapsed : 0)),
    black: Math.max(0, c.blackMs - (c.active === 'black' ? elapsed : 0)),
  };
}

/** Has the side to move run out of time at `now`? */
export function flagged(c: ClockState, now: number): boolean {
  return c.runningSince !== null && remaining(c, now)[c.active] <= 0;
}

/** Milliseconds until the side to move flags (Infinity if stopped). */
export function msUntilFlag(c: ClockState, now: number): number {
  return c.runningSince === null ? Infinity : remaining(c, now)[c.active];
}

/**
 * Charge the mover for their thinking time, add the increment and start the
 * opponent's clock. Returns null if the mover had already flagged.
 */
export function switchClock(c: ClockState, now: number, incrementMs = 0): ClockState | null {
  if (flagged(c, now)) return null;
  const r = remaining(c, now);
  const next: Color = c.active === 'white' ? 'black' : 'white';
  return {
    whiteMs: c.active === 'white' ? r.white + incrementMs : c.whiteMs,
    blackMs: c.active === 'black' ? r.black + incrementMs : c.blackMs,
    active: next,
    runningSince: now,
  };
}

/** Freeze the clock at `now`, charging the side to move. */
export function stopClock(c: ClockState, now: number): ClockState {
  const r = remaining(c, now);
  return { whiteMs: r.white, blackMs: r.black, active: c.active, runningSince: null };
}
