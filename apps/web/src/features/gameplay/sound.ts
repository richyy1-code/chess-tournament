/**
 * Move sounds: a wooden "tock" for a move and a sharper double knock for a
 * capture, made with Web Audio so there are no sound files to load or
 * license. Browsers only allow sound after the person has interacted with
 * the page, so the first sound may be silent until they click or tap.
 */

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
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
  if (!noise) {
    noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.08), ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
  }
  return ctx;
}

/** One knock: a short filtered noise burst (the wood) over a low thump (the board). */
function knock(a: AudioContext, at: number, pitch: number, gain: number) {
  const src = a.createBufferSource();
  src.buffer = noise;
  const band = a.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = pitch;
  band.Q.value = 4;
  const g = a.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.001, at + 0.07);
  src.connect(band).connect(g).connect(a.destination);
  src.start(at);
  src.stop(at + 0.08);

  const osc = a.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(pitch / 8, at);
  osc.frequency.exponentialRampToValueAtTime(pitch / 16, at + 0.06);
  const og = a.createGain();
  og.gain.setValueAtTime(gain * 0.6, at);
  og.gain.exponentialRampToValueAtTime(0.001, at + 0.06);
  osc.connect(og).connect(a.destination);
  osc.start(at);
  osc.stop(at + 0.07);
}

/** Play the sound for a move given its SAN ("Nf3", "exd5", "O-O"). */
export function playMoveSound(san: string | undefined) {
  if (!san || !soundOn()) return;
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.005;
  if (san.includes('x')) {
    knock(a, t, 1500, 0.9);
    knock(a, t + 0.045, 1100, 0.7);
  } else {
    knock(a, t, 1250, 0.8);
  }
}
