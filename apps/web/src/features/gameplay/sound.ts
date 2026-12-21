/**
 * Game sounds, made in code so there are no sound files to load or license.
 *
 * Moves: a crisp wooden "clack", built from a few short, high resonances of a
 * piece hitting a board, with almost no bass. Captures are a louder, double
 * clack. End of game: a short marimba-like phrase, rising for a win, falling
 * for a loss, level for a draw.
 *
 * Browsers only allow sound after the person has interacted with the page,
 * so the first sound may be silent until they click or tap.
 */

let ctx: AudioContext | null = null;
const buffers = new Map<string, AudioBuffer>();
const KEY = 'sound';

export function soundOn() {
  return localStorage.getItem(KEY) !== 'off';
}

export function setSoundOn(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
}

function audio() {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null;
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  return ctx;
}

/** A small seeded random source, so every clack sounds the same. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32 - 0.5;
  };
}

/**
 * One wooden clack into `out` at sample `start`: a 3 ms noise tick for the
 * contact, plus damped resonances of the wood. The lowest one sits near 1 kHz,
 * so there is no thud.
 */
export function clack(out: Float32Array, rate: number, start: number, gain: number, pitch = 1) {
  const modes = [
    { f: 1050, a: 1, d: 0.028 },
    { f: 2210, a: 0.7, d: 0.018 },
    { f: 3480, a: 0.45, d: 0.011 },
    { f: 5150, a: 0.3, d: 0.007 },
  ];
  const r = rng(7);
  const len = Math.min(out.length - start, Math.floor(rate * 0.12));
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const t = i / rate;
    let s = 0;
    for (const m of modes) s += m.a * Math.exp(-t / m.d) * Math.sin(2 * Math.PI * m.f * pitch * t);
    // The contact tick: high-passed noise that dies in a few milliseconds.
    const n = r();
    s += (n - prev) * 1.6 * Math.exp(-t / 0.0015);
    prev = n;
    // A soft 1 ms attack so the start doesn't pop.
    out[start + i]! += gain * 0.32 * s * Math.min(1, t / 0.001);
  }
}

/** One mallet note: a sine with a faint fourth harmonic, ringing out like a marimba bar. */
function bar(out: Float32Array, rate: number, start: number, freq: number, gain: number, ring = 0.35) {
  const len = Math.min(out.length - start, Math.floor(rate * ring * 4));
  for (let i = 0; i < len; i++) {
    const t = i / rate;
    const env = Math.min(1, t / 0.004) * Math.exp(-t / ring);
    const s = Math.sin(2 * Math.PI * freq * t) + 0.18 * Math.sin(2 * Math.PI * freq * 4 * t) * Math.exp(-t / 0.05);
    out[start + i]! += gain * 0.34 * env * s;
  }
}

const NOTE = { G4: 392, Bb4: 466.16, C5: 523.25, D5: 587.33, Eb5: 622.25, E5: 659.25, G5: 783.99, C6: 1046.5 };

type Kind = 'move' | 'capture' | 'castle' | 'win' | 'loss' | 'draw' | 'end';

/** Builds the samples for a sound; exported so tests can check them. */
export function render(kind: Kind, rate: number): Float32Array {
  const at = (s: number) => Math.floor(s * rate);
  const seconds = kind === 'move' || kind === 'capture' || kind === 'castle' ? 0.2 : 1.8;
  const out = new Float32Array(at(seconds));
  switch (kind) {
    case 'move':
      clack(out, rate, 0, 0.85);
      break;
    case 'capture':
      clack(out, rate, 0, 1, 1.08);
      clack(out, rate, at(0.032), 0.75, 0.94);
      break;
    case 'castle':
      clack(out, rate, 0, 0.8);
      clack(out, rate, at(0.075), 0.7, 1.05);
      break;
    case 'win': // C E G, then a ringing high C with a G under it
      bar(out, rate, 0, NOTE.C5, 0.8);
      bar(out, rate, at(0.11), NOTE.E5, 0.8);
      bar(out, rate, at(0.22), NOTE.G5, 0.85);
      bar(out, rate, at(0.36), NOTE.C6, 0.9, 0.5);
      bar(out, rate, at(0.36), NOTE.G5, 0.45, 0.5);
      break;
    case 'loss': // a soft falling minor phrase
      bar(out, rate, 0, NOTE.Eb5, 0.6);
      bar(out, rate, at(0.18), NOTE.C5, 0.55);
      bar(out, rate, at(0.36), NOTE.G4, 0.55, 0.45);
      break;
    case 'draw':
      bar(out, rate, 0, NOTE.D5, 0.65);
      bar(out, rate, at(0.2), NOTE.D5, 0.65, 0.45);
      bar(out, rate, at(0.2), NOTE.G4, 0.4, 0.45);
      break;
    case 'end': // for people watching
      bar(out, rate, 0, NOTE.G4, 0.6);
      bar(out, rate, at(0.16), NOTE.C5, 0.65, 0.45);
      break;
  }
  return out;
}

function play(kind: Kind) {
  if (!soundOn()) return;
  const a = audio();
  if (!a) return;
  let buf = buffers.get(kind);
  if (!buf) {
    const data = render(kind, a.sampleRate);
    buf = a.createBuffer(1, data.length, a.sampleRate);
    buf.getChannelData(0).set(data);
    buffers.set(kind, buf);
  }
  const src = a.createBufferSource();
  src.buffer = buf;
  src.connect(a.destination);
  src.start(a.currentTime + 0.005);
}

/** Play the sound for a move given its SAN ("Nf3", "exd5", "O-O"). */
export function playMoveSound(san: string | undefined) {
  if (!san) return;
  play(san.includes('x') ? 'capture' : san.startsWith('O-O') ? 'castle' : 'move');
}

/** Play the end-of-game sound: how it went for you, or a neutral chime when watching. */
export function playEndSound(outcome: 'win' | 'loss' | 'draw' | 'end') {
  play(outcome);
}
