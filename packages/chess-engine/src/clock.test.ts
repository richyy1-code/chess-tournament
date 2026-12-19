import { describe, it, expect } from 'vitest';
import { startClock, remaining, switchClock, flagged, msUntilFlag, stopClock } from './clock.ts';

const T0 = 1_000_000;

describe('clock', () => {
  it('runs only the side to move', () => {
    const c = startClock({ white: 900_000, black: 900_000 }, T0);
    expect(remaining(c, T0 + 5_000)).toEqual({ white: 895_000, black: 900_000 });
  });

  it('charges the mover and starts the opponent', () => {
    const c = switchClock(startClock({ white: 900_000, black: 900_000 }, T0), T0 + 12_000)!;
    expect(c).toMatchObject({ whiteMs: 888_000, blackMs: 900_000, active: 'black', runningSince: T0 + 12_000 });
    expect(remaining(c, T0 + 20_000)).toEqual({ white: 888_000, black: 892_000 });
  });

  it('adds the increment', () => {
    const c = switchClock(startClock({ white: 1000, black: 1000 }, T0), T0 + 400, 2000)!;
    expect(c.whiteMs).toBe(2600);
  });

  it('flags at zero and refuses late moves', () => {
    const c = startClock({ white: 300_000, black: 240_000 }, T0);
    expect(msUntilFlag(c, T0 + 100_000)).toBe(200_000);
    expect(flagged(c, T0 + 299_999)).toBe(false);
    expect(flagged(c, T0 + 300_000)).toBe(true);
    expect(switchClock(c, T0 + 300_001)).toBeNull();
  });

  it('keeps running for a disconnected player and can be frozen', () => {
    const c = startClock({ white: 60_000, black: 60_000 }, T0);
    const s = stopClock(c, T0 + 30_000);
    expect(s).toMatchObject({ whiteMs: 30_000, runningSince: null });
    expect(remaining(s, T0 + 999_999)).toEqual({ white: 30_000, black: 60_000 });
    expect(msUntilFlag(s, T0)).toBe(Infinity);
  });
});
