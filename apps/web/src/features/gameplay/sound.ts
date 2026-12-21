/**
 * Game sounds.
 *
 * The real sounds are recordings from chess-console by Stefan Haack
 * (https://github.com/shaack/chess-console), licensed CC BY 4.0
 * (https://creativecommons.org/licenses/by/4.0/); see the credit on the
 * About page. They live in one file and are cut into slices here.
 * Until that file has loaded, a sound made in code stands in.
 *
 * Phones (iPhone above all) only let a page make sound from inside a tap,
 * and can pause it again later (a call, the app going to the background).
 * So the audio is unlocked on every tap until it's running.
 */
import spriteUrl from './sounds/chess-sounds.mp3';

let ctx: AudioContext | null = null;
const buffers = new Map<string, AudioBuffer>();
const KEY = 'sound';

export function soundOn() {
  return localStorage.getItem(KEY) !== 'off';
}

export function setSoundOn(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
}

type Ctor = typeof AudioContext;
function audio() {
  if (typeof window === 'undefined') return null;
  const C: Ctor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: Ctor }).webkitAudioContext;
  if (!C) return null;
  if (!ctx || ctx.state === 'closed') {
    ctx = new C();
    buffers.clear();
    sprite = null;
    loading = null;
  }
  if (ctx.state !== 'running') void ctx.resume().catch(() => undefined);
  return ctx;
}

/** Where each sound sits in the recording, in seconds. */
const SLICES = {
  start: [0, 0.9],
  win: [0.9, 1.8],
  loss: [2.7, 0.9],
  check: [3.6, 0.45],
  move: [4.5, 0.2],
  capture: [6.3, 0.2],
  castle: [7.65, 0.2],
  promote: [9.0, 0.45],
  draw: [9.45, 1.35],
} as const;

let sprite: AudioBuffer | null = null;
let loading: Promise<void> | null = null;
/** Each slice is played at a level that brings its loudest point to about the same height. */
const levels = new Map<string, number>();

let bytes: Promise<ArrayBuffer> | null = null;
/** Starts downloading the sounds, so the first move already has the real one. */
export function preloadSounds() {
  bytes ??= fetch(spriteUrl).then((r) => {
    if (!r.ok) throw new Error(`sounds: ${r.status}`);
    return r.arrayBuffer();
  });
  bytes.catch(() => { bytes = null; });
  return bytes;
}

function loadSprite(a: AudioContext) {
  loading ??= preloadSounds()
    .then((b) => new Promise<AudioBuffer>((ok, fail) => a.decodeAudioData(b.slice(0), ok, fail)))
    .then((buf) => {
      const d = buf.getChannelData(0);
      for (const [k, [o, len]] of Object.entries(SLICES)) {
        let peak = 0;
        for (let i = Math.floor(o * buf.sampleRate); i < Math.min(d.length, (o + len) * buf.sampleRate); i++) peak = Math.max(peak, Math.abs(d[i]!));
        levels.set(k, peak > 0 ? Math.min(6, 0.8 / peak) : 1);
      }
      sprite = buf;
    })
    .catch(() => {
      loading = null; // try again next time
    });
}

/**
 * Wakes the audio from inside a tap or key press. iOS needs this: sound
 * started from a network message (your opponent's move) stays silent
 * unless the page was unlocked by a touch first.
 */
function unlock() {
  const a = audio();
  if (!a) return;
  loadSprite(a);
  // A silent blip, which is what iOS waits for before it lets sound out.
  const src = a.createBufferSource();
  src.buffer = a.createBuffer(1, 1, 22050);
  src.connect(a.destination);
  src.start(0);
}

if (typeof window !== 'undefined') {
  // Mix with music and podcasts instead of stopping them (Safari 17+).
  const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
  if (session) session.type = 'ambient';
  for (const ev of ['pointerdown', 'touchend', 'keydown'] as const) {
    window.addEventListener(ev, () => { if (!ctx || ctx.state !== 'running' || !sprite) unlock(); }, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ctx && ctx.state !== 'running') void ctx.resume().catch(() => undefined);
  });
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

type Synth = 'move' | 'capture' | 'castle' | 'win' | 'loss' | 'draw' | 'end';
type Kind = Synth | 'start' | 'check' | 'promote';

/** Builds the samples for a sound; exported so tests can check them. */
export function render(kind: Synth, rate: number): Float32Array {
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
  loadSprite(a);
  const slice = kind === 'end' ? 'draw' : kind;
  if (sprite) {
    const [o, len] = SLICES[slice];
    const src = a.createBufferSource();
    src.buffer = sprite;
    const g = a.createGain();
    g.gain.value = levels.get(slice) ?? 1;
    src.connect(g).connect(a.destination);
    src.start(a.currentTime + 0.005, o, len);
    return;
  }
  // Still unpacking the recording (the first tap): play it as soon as it's ready, if that's quick.
  if (loading) {
    const asked = performance.now();
    void loading.then(() => {
      if (sprite && performance.now() - asked < 400) play(kind);
      else if (!sprite) playSynth(a, kind);
    });
    return;
  }
  playSynth(a, kind);
}

/** The sound made in code, for when the recording can't be had. */
function playSynth(a: AudioContext, kind: Kind) {
  const synth: Synth = kind === 'start' || kind === 'check' || kind === 'promote' ? 'move' : kind;
  let buf = buffers.get(synth);
  if (!buf) {
    const data = render(synth, a.sampleRate);
    buf = a.createBuffer(1, data.length, a.sampleRate);
    buf.getChannelData(0).set(data);
    buffers.set(synth, buf);
  }
  const src = a.createBufferSource();
  src.buffer = buf;
  src.connect(a.destination);
  src.start(a.currentTime + 0.005);
}

/** Which sound a move makes, from its SAN ("Nf3", "exd5", "O-O", "Qh4+", "e8=Q"). */
export function moveSoundFor(san: string): Kind {
  if (san.includes('+')) return 'check';
  if (san.includes('x')) return 'capture';
  if (san.startsWith('O-O')) return 'castle';
  if (san.includes('=')) return 'promote';
  return 'move';
}

/** Play the sound for a move given its SAN. A mating move plays as a move; the game-over sound follows. */
export function playMoveSound(san: string | undefined) {
  if (!san) return;
  play(moveSoundFor(san.replace('#', '')));
}

/** The game has started. */
export function playStartSound() {
  play('start');
}

/** Play the end-of-game sound: how it went for you, or a neutral one when watching. */
export function playEndSound(outcome: 'win' | 'loss' | 'draw' | 'end') {
  play(outcome);
}
