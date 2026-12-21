import { describe, it, expect } from 'vitest';
import { planSessions, clashes, findConflicts, knockoutRounds, type Interval } from './schedule.ts';

const at = (hhmm: string) => Date.parse(`2027-01-10T${hhmm}:00Z`);
const iv = (a: string, b: string): Interval => ({ start: at(a), end: at(b) });

describe('planSessions', () => {
  it('leaves a 1-minute gap between league rounds', () => {
    const s = planSessions({ startsAt: at('10:00'), leagueRounds: 4, knockoutRounds: 0 });
    expect(s.map((x) => new Date(x.start).toISOString().slice(11, 16))).toEqual(['10:00', '10:31', '11:02', '11:33']);
    expect(s.at(-1)!.end).toBe(at('12:03'));
  });

  it('gives each knockout round three sessions plus an Armageddon reserve', () => {
    const s = planSessions({ startsAt: at('10:00'), leagueRounds: 2, knockoutRounds: knockoutRounds(4), tiebreakReserveMinutes: 15 });
    const ko = s.filter((x) => x.type === 'knockout');
    expect(ko).toHaveLength(8);
    expect(ko.filter((x) => x.round === 1).map((x) => x.slot)).toEqual([1, 2, 3, 4]);
    // League 10:00 and 10:31 (ends 11:01), then the 10-minute break.
    expect(ko[0].start).toBe(at('11:11'));
    // One minute between games.
    expect(ko.slice(0, 3).map((x) => new Date(x.start).toISOString().slice(11, 16))).toEqual(['11:11', '11:42', '12:13']);
    expect(ko[3]).toMatchObject({ slot: 4, start: at('12:44'), end: at('12:59') });
    // And one minute before the next knockout round.
    expect(ko[4].start).toBe(at('13:00'));
  });
});

describe('conflict detection (spec §4B)', () => {
  it('rejects overlapping sessions', () => {
    expect(clashes(iv('10:00', '10:30'), iv('10:20', '10:50'))).toBe(true);
  });
  it('accepts sessions with a 10 minute buffer', () => {
    expect(clashes(iv('10:00', '10:30'), iv('10:40', '11:10'))).toBe(false);
  });
  it('rejects a gap shorter than the buffer', () => {
    expect(clashes(iv('10:00', '10:30'), iv('10:35', '11:05'))).toBe(true);
  });
  it('checks whole reserved sessions, not game length', () => {
    // A game that ended at 10:12 still holds its session until 10:30.
    expect(clashes(iv('10:00', '10:30'), iv('10:25', '10:55'))).toBe(true);
  });

  it('finds the same conflicts as a brute-force check on large random data', () => {
    let seed = 99;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
    const mk = (n: number) =>
      Array.from({ length: n }, (_, i) => {
        const start = at('08:00') + Math.floor(rand() * 2000) * 60_000;
        return { id: i, start, end: start + 30 * 60_000 };
      });
    const existing = mk(3000);
    const candidate = mk(200);
    const fast = findConflicts(existing, candidate).map(([e, c]) => `${e.id}:${c.id}`).sort();
    const slow: string[] = [];
    for (const e of existing) for (const c of candidate) if (clashes(e, c)) slow.push(`${e.id}:${c.id}`);
    expect(fast).toEqual(slow.sort());
  });

  it('accepts exactly the buffer in the sweep too', () => {
    expect(findConflicts([iv('10:00', '10:30')], [iv('10:40', '11:10')])).toEqual([]);
    expect(findConflicts([iv('10:00', '10:30')], [iv('10:20', '10:50')])).toHaveLength(1);
  });
});
