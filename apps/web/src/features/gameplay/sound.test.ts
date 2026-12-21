import { describe, it, expect } from 'vitest';
import { moveSoundFor, render } from './sound.ts';
import { outcomeFor } from './outcome.ts';
import type { GameView } from '@ct/shared-types';

/** Share of a sound's energy below `hz`, from a plain DFT of its opening. */
function lowShare(d: Float32Array, rate: number, hz: number) {
  const n = Math.min(2048, d.length);
  let low = 0;
  let all = 0;
  for (let f = 40; f < 8000; f += 40) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const w = (2 * Math.PI * f * i) / rate;
      re += d[i]! * Math.cos(w);
      im -= d[i]! * Math.sin(w);
    }
    const e = re * re + im * im;
    all += e;
    if (f < hz) low += e;
  }
  return low / all;
}

describe('game sounds', () => {
  it('move and capture clacks are short, bright and never clip', () => {
    for (const k of ['move', 'capture', 'castle'] as const) {
      const d = render(k, 48000);
      const peak = d.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
      expect(peak).toBeGreaterThan(0.3);
      expect(peak).toBeLessThan(1);
      expect(lowShare(d, 48000, 400)).toBeLessThan(0.01); // no bass thud
      expect(d.length / 48000).toBeLessThanOrEqual(0.2);
    }
  });

  it('end-of-game phrases stay below clipping', () => {
    for (const k of ['win', 'loss', 'draw', 'end'] as const) {
      const d = render(k, 44100);
      const peak = d.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
      expect(peak).toBeGreaterThan(0.1);
      expect(peak).toBeLessThan(1);
    }
  });
});

describe('which sound a move makes', () => {
  it('matches the move', () => {
    expect(moveSoundFor('Nf3')).toBe('move');
    expect(moveSoundFor('exd5')).toBe('capture');
    expect(moveSoundFor('O-O-O')).toBe('castle');
    expect(moveSoundFor('Qxf7+')).toBe('check');
    expect(moveSoundFor('e8=Q')).toBe('promote');
  });
});

describe('game over card', () => {
  const view = (over: Partial<GameView>) =>
    ({ white: { username: 'alice' }, black: { username: 'bob' }, kind: 'league', status: 'completed', ...over }) as GameView;

  it('tells each player how it went', () => {
    const v = view({ result: '0-1', termination: 'checkmate' });
    expect(outcomeFor(v, 'black')).toEqual({ outcome: 'win', title: 'You won!', detail: 'By checkmate.' });
    expect(outcomeFor(v, 'white')).toMatchObject({ outcome: 'loss', title: 'You lost' });
    expect(outcomeFor(v, null)).toMatchObject({ outcome: 'end', title: 'bob wins' });
  });

  it('treats an Armageddon draw as a Black win', () => {
    const v = view({ result: '1/2-1/2', termination: 'draw_agreement', kind: 'armageddon' });
    expect(outcomeFor(v, 'black').outcome).toBe('win');
    expect(outcomeFor(v, 'white').outcome).toBe('loss');
    expect(outcomeFor(view({ result: '1/2-1/2', termination: 'stalemate' }), 'white')).toMatchObject({ outcome: 'draw', detail: 'By stalemate.' });
  });
});
