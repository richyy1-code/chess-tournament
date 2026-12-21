import { RULES } from '@ct/shared-types';

/** A reserved time slot. Times are UTC epoch milliseconds. */
export interface Interval {
  start: number;
  end: number;
}

export interface PlannedSession extends Interval {
  type: 'league' | 'knockout';
  round: number;
  /** League: 1. Knockout: 1 to 3 for games, 4 for the Armageddon reserve. */
  slot: number;
}

export interface PlanOptions {
  startsAt: number;
  leagueRounds: number;
  /** log2(qualifiers): 2 for 4 qualifiers, 3 for 8, and so on. */
  knockoutRounds: number;
  sessionMinutes?: number;
  /** Reserved after each knockout round's third game for Armageddon. */
  tiebreakReserveMinutes?: number;
  /** Pause between the league and the knockout (qualification, publishing the bracket). Default 10. */
  breakBeforeKnockoutMinutes?: number;
  /** Gap between one round and the next (default 1). */
  roundGapMinutes?: number;
  /** Gap between games of the same knockout round (default 1). */
  gameGapMinutes?: number;
}

const MIN = 60_000;

/**
 * Lay out a tournament's sessions (spec §4A): one session per league
 * round, then three game sessions and an Armageddon reserve per knockout
 * round. Games are 1 minute apart throughout (league rounds, knockout
 * games and rounds); the only long break is 10 minutes between the league
 * and the knockout, so a game that runs
 * to the end of its slot still leaves time to get to the next board.
 *
 * This is the latest each session can start. The runner starts a round
 * sooner when the one before finishes early, keeping the same gaps.
 */
export function planSessions(o: PlanOptions): PlannedSession[] {
  const session = (o.sessionMinutes ?? RULES.sessionMinutes) * MIN;
  const reserve = (o.tiebreakReserveMinutes ?? 15) * MIN;
  const roundGap = (o.roundGapMinutes ?? RULES.roundGapMinutes) * MIN;
  const gameGap = (o.gameGapMinutes ?? RULES.gameGapMinutes) * MIN;
  const out: PlannedSession[] = [];
  let t = o.startsAt;
  for (let r = 1; r <= o.leagueRounds; r++) {
    if (r > 1) t += roundGap;
    out.push({ type: 'league', round: r, slot: 1, start: t, end: t + session });
    t += session;
  }
  if (o.knockoutRounds > 0 && o.leagueRounds > 0) t += (o.breakBeforeKnockoutMinutes ?? RULES.knockoutBreakMinutes) * MIN;
  for (let r = 1; r <= o.knockoutRounds; r++) {
    if (r > 1) t += roundGap;
    for (let slot = 1; slot <= RULES.knockoutGamesPerMatch; slot++) {
      if (slot > 1) t += gameGap;
      out.push({ type: 'knockout', round: r, slot, start: t, end: t + session });
      t += session;
    }
    t += gameGap;
    out.push({ type: 'knockout', round: r, slot: 4, start: t, end: t + reserve });
    t += reserve;
  }
  return out;
}

/** Number of knockout rounds for a bracket of Q qualifiers. */
export function knockoutRounds(qualifiers: number): number {
  return Math.round(Math.log2(qualifiers));
}

/**
 * Do two reserved sessions clash, counting the required buffer between
 * them? Touching sessions are fine only if the gap is at least `bufferMs`.
 */
export function clashes(a: Interval, b: Interval, bufferMs = RULES.bufferMinutes * MIN): boolean {
  return a.start < b.end + bufferMs && b.start < a.end + bufferMs;
}

/**
 * Every pair (existing, candidate) that clashes (spec §4B). Runs in
 * O((n + m) log(n + m) + k) with a sweep, so it scales to thousands of
 * reservations.
 */
export function findConflicts<E extends Interval, C extends Interval>(
  existing: E[],
  candidate: C[],
  bufferMs = RULES.bufferMinutes * MIN,
): [E, C][] {
  type Ev = { t: number; open: boolean; side: 0 | 1; item: E | C };
  const events: Ev[] = [];
  for (const e of existing) events.push({ t: e.start, open: true, side: 0, item: e }, { t: e.end + bufferMs, open: false, side: 0, item: e });
  for (const c of candidate) events.push({ t: c.start, open: true, side: 1, item: c }, { t: c.end + bufferMs, open: false, side: 1, item: c });
  // Closings before openings at the same instant: a gap of exactly the buffer is allowed.
  events.sort((x, y) => x.t - y.t || Number(x.open) - Number(y.open));
  const active: [Set<E>, Set<C>] = [new Set(), new Set()];
  const out: [E, C][] = [];
  for (const ev of events) {
    if (!ev.open) {
      (active[ev.side] as Set<E | C>).delete(ev.item);
      continue;
    }
    if (ev.side === 0) for (const c of active[1]) out.push([ev.item as E, c]);
    else for (const e of active[0]) out.push([e, ev.item as C]);
    (active[ev.side] as Set<E | C>).add(ev.item);
  }
  return out;
}
