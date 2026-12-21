/**
 * Soft vibrations for moves and the end of a game. No sound at all.
 *
 * Android browsers have the Vibration API. iPhone Safari doesn't, but
 * Safari 18+ gives a light haptic tap when a switch control is toggled,
 * so a hidden switch is toggled once per pulse there. iPhones can't vary
 * the strength or length, only the number of taps. Phones may ignore
 * vibrations until the person has tapped the page once, and iPhones may
 * skip taps that don't come straight from a touch (your opponent's move).
 */

const KEY = 'haptics';

export function hapticsOn() {
  return localStorage.getItem(KEY) !== 'off';
}

export function setHapticsOn(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
}

let iosSwitch: HTMLLabelElement | null = null;

function iosTap() {
  if (!iosSwitch) {
    const label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    label.appendChild(input);
    document.body.appendChild(label);
    iosSwitch = label;
  }
  iosSwitch.click();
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
  const pattern = PATTERNS[kind];
  try {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate([...pattern]);
      return;
    }
    // iPhone: one tap per pulse, spaced like the pattern.
    let at = 0;
    pattern.forEach((len, i) => {
      if (i % 2 === 0) {
        if (at === 0) iosTap();
        else setTimeout(iosTap, at);
      }
      at += len;
    });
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
