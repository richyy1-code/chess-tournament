import { describe, it, expect } from 'vitest';
import { seedOrder, firstRoundMatchups, nextRoundMatchups, matchupState, type MatchGame } from './knockout.ts';

describe('bracket', () => {
  it('seeds so the top two meet only in the final', () => {
    expect(seedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    expect(() => seedOrder(6)).toThrow();
  });

  it('builds the first round with the higher seed as player A', () => {
    const q = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
    expect(firstRoundMatchups(q).map((m) => `${m.playerA}-${m.playerB}`)).toEqual(['s1-s8', 's4-s5', 's2-s7', 's3-s6']);
    expect(nextRoundMatchups(['s1', 's4', 's2', 's3']).map((m) => `${m.playerA}-${m.playerB}`)).toEqual(['s1-s4', 's2-s3']);
  });
});

describe('three-game matchup', () => {
  const m = { playerA: 'A', playerB: 'B' };
  const g = (white: string, result: MatchGame['result']): MatchGame => ({ white, black: white === 'A' ? 'B' : 'A', result });

  it('starts with A as White, then B', () => {
    expect(matchupState(m, [], null)).toEqual({ kind: 'next_game', gameNumber: 1, white: 'A', black: 'B' });
    expect(matchupState(m, [g('A', '1/2-1/2')], null)).toMatchObject({ gameNumber: 2, white: 'B' });
  });

  it('draws game 3 colours from the rng', () => {
    const two = [g('A', '1/2-1/2'), g('B', '1/2-1/2')];
    expect(matchupState(m, two, null, () => 0.1)).toMatchObject({ gameNumber: 3, white: 'A' });
    expect(matchupState(m, two, null, () => 0.9)).toMatchObject({ gameNumber: 3, white: 'B' });
  });

  it('ends early at 2-0', () => {
    expect(matchupState(m, [g('A', '1-0'), g('B', '0-1')], null)).toMatchObject({ kind: 'decided', winner: 'A', score: { a: 2, b: 0 } });
  });

  it('decides on aggregate after three games', () => {
    const games = [g('A', '1/2-1/2'), g('B', '1-0'), g('A', '1/2-1/2')];
    expect(matchupState(m, games, null)).toMatchObject({ kind: 'decided', winner: 'B', score: { a: 1, b: 2 } });
  });

  it('goes to Armageddon on 1.5-1.5, and Black advances on a draw', () => {
    const games = [g('A', '1/2-1/2'), g('B', '1/2-1/2'), g('A', '1/2-1/2')];
    const s = matchupState(m, games, null);
    expect(s).toEqual({ kind: 'armageddon', white: 'B', black: 'A' });
    expect(matchupState(m, games, { white: 'B', black: 'A', result: '1/2-1/2' })).toMatchObject({ kind: 'decided', winner: 'A', armageddon: true });
    expect(matchupState(m, games, { white: 'B', black: 'A', result: '1-0' })).toMatchObject({ kind: 'decided', winner: 'B', armageddon: true });
  });

  it('rejects games from another matchup', () => {
    expect(() => matchupState(m, [{ white: 'A', black: 'C', result: '1-0' }], null)).toThrow();
  });
});
