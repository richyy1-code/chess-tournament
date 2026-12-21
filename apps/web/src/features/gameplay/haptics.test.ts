import { describe, it, expect } from 'vitest';
import { buzzFor, PATTERNS } from './haptics.ts';
import { loserOf, outcomeFor } from './outcome.ts';
import type { GameView } from '@ct/shared-types';

describe('vibrations', () => {
  it('match the move', () => {
    expect(buzzFor('Nf3')).toBe('move');
    expect(buzzFor('exd5')).toBe('capture');
    expect(buzzFor('O-O-O')).toBe('castle');
    expect(buzzFor('Qxf7+')).toBe('check');
    expect(buzzFor('e8=Q')).toBe('promote');
  });

  it('stay soft: short pulses only', () => {
    for (const p of Object.values(PATTERNS)) p.forEach((ms, i) => i % 2 === 0 && expect(ms).toBeLessThanOrEqual(70));
  });
});

describe('game over outcome', () => {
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

describe('fallen king', () => {
  it('is the loser, and nobody on a normal draw', () => {
    expect(loserOf({ status: 'completed', result: '1-0', kind: 'league' })).toBe('black');
    expect(loserOf({ status: 'completed', result: '0-1', kind: 'league' })).toBe('white');
    expect(loserOf({ status: 'completed', result: '1/2-1/2', kind: 'league' })).toBeNull();
    expect(loserOf({ status: 'completed', result: '1/2-1/2', kind: 'armageddon' })).toBe('white');
    expect(loserOf({ status: 'in_progress', result: '*', kind: 'league' })).toBeNull();
  });
});
