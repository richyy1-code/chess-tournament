/**
 * Soft vibrations for moves and the end of a game. No sound at all.
 *
 * Uses the Vibration API, which Android browsers have. iPhone Safari has
 * no way for a page to vibrate (its only haptic is the user's own tap on a
 * switch control), so on iPhone this does nothing and the toggle is hidden.
 */

const KEY = 'haptics';

/**
 * Whether this device can vibrate at all: Android phones yes; iPhones and
 * laptops no (desktop Chrome has the API but no motor, so touch screens only).
 */
export function canVibrate() {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
    && typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
}

export function hapticsOn() {
  return localStorage.getItem(KEY) !== 'off';
}

export function setHapticsOn(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
}

/** Pulse pattern in ms: on, off, on, … */
export type Pattern = readonly number[];

export const PATTERNS = {
  move: [12],
  capture: [24],
  castle: [12, 60, 12],
  check: [18, 70, 18],
  promote: [24],
  start: [15, 90, 15],
  win: [35, 80, 35, 80, 70],
  loss: [60],
  draw: [30, 90, 30],
  end: [30],
} as const satisfies Record<string, Pattern>;

export type Buzz = keyof typeof PATTERNS;

function buzz(kind: Buzz) {
  if (typeof window === 'undefined' || !hapticsOn()) return;
  if (!canVibrate()) return;
  try {
    navigator.vibrate([...PATTERNS[kind]]);
  } catch {
    // Vibration is a nicety; never let it break a move.
  }
}

/** Which vibration a move makes, from its SAN ("Nf3", "exd5", "O-O", "Qh4+", "e8=Q"). */
export function buzzFor(san: string): Buzz {
  if (san.includes('+')) return 'check';
  if (san.includes('x')) return 'capture';
  if (san.startsWith('O-O')) return 'castle';
  if (san.includes('=')) return 'promote';
  return 'move';
}

/** A soft tap for a move. A mating move taps as a move; the game-over pattern follows. */
export function buzzMove(san: string | undefined) {
  if (san) buzz(buzzFor(san.replace('#', '')));
}

export function buzzStart() {
  buzz('start');
}

/** How the game went for you, or a single tap when watching. */
export function buzzEnd(outcome: 'win' | 'loss' | 'draw' | 'end') {
  buzz(outcome);
}
