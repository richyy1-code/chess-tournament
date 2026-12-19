import { describe, it, expect } from 'vitest';
import { canStart, defaultLeagueRounds, qualifierCount, pointsFor } from './rules.ts';

describe('tournament rules', () => {
  it('needs four participants to start', () => {
    expect(canStart(3)).toBe(false);
    expect(canStart(4)).toBe(true);
    expect(() => qualifierCount(3)).toThrow();
  });

  it.each([
    [4, 2], [7, 2], [8, 3], [15, 3], [16, 4], [200, 4],
  ])('%i participants play %i league rounds', (n, rounds) => {
    expect(defaultLeagueRounds(n)).toBe(rounds);
  });

  it.each([
    [4, 4], [12, 4], [16, 4], [20, 8], [32, 8], [40, 16], [64, 16], [100, 32],
  ])('%i participants give %i qualifiers', (n, q) => {
    expect(qualifierCount(n)).toBe(q);
  });

  it('scores games', () => {
    expect(pointsFor('1-0')).toEqual({ white: 1, black: 0 });
    expect(pointsFor('0-1')).toEqual({ white: 0, black: 1 });
    expect(pointsFor('1/2-1/2')).toEqual({ white: 0.5, black: 0.5 });
    expect(() => pointsFor('*')).toThrow();
  });
});
