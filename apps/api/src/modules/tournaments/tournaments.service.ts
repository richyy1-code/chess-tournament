import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm';
import { schema, type Db, type TournamentSettings } from '@ct/database';
import { RULES, armageddonFor, armageddonReserveFor, sessionMinutesFor, type TimeControl, type TournamentStatus } from '@ct/shared-types';
import {
  canStart, defaultLeagueRounds, findConflicts, knockoutRounds, planSessions, qualifierCount,
} from '@ct/tournament-engine';
import type { CreateTournamentInput } from '@ct/validation';
import { DomainError } from '../../lib/errors.ts';
import { audit } from '../audit/audit.ts';

const { tournaments, registrations, tournamentRounds, sessions, reservations, users, standings, pairings, games } = schema;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type TournamentRow = typeof tournaments.$inferSelect;

export const DEFAULT_SETTINGS: TournamentSettings = {
  timeControl: RULES.standard,
  armageddon: RULES.armageddon,
  sessionMinutes: RULES.sessionMinutes,
  bufferMinutes: RULES.bufferMinutes,
  tiebreakReserveMinutes: 15,
  breakBeforeKnockoutMinutes: RULES.knockoutBreakMinutes,
  roundGapMinutes: RULES.roundGapMinutes,
  gameGapMinutes: RULES.gameGapMinutes,
};

/** Gaps for a tournament (older tournaments don't store them). */
export function gapsFor(t: Pick<TournamentRow, 'settings'>) {
  return {
    roundGapMs: (t.settings.roundGapMinutes ?? RULES.roundGapMinutes) * 60_000,
    gameGapMs: (t.settings.gameGapMinutes ?? RULES.gameGapMinutes) * 60_000,
    knockoutBreakMs: (t.settings.breakBeforeKnockoutMinutes ?? RULES.knockoutBreakMinutes) * 60_000,
  };
}

/** Settings for a time control: session length and Armageddon follow from it. */
export function settingsFor(tc?: { minutes: number; increment: number }): TournamentSettings {
  if (!tc) return DEFAULT_SETTINGS;
  const timeControl = { white: Math.round(tc.minutes * 60), black: Math.round(tc.minutes * 60), increment: tc.increment };
  return {
    ...DEFAULT_SETTINGS,
    timeControl,
    armageddon: armageddonFor(timeControl),
    sessionMinutes: sessionMinutesFor(timeControl),
    tiebreakReserveMinutes: armageddonReserveFor(timeControl),
  };
}

/** Rounds for a field of `participants` (upper bound while registration is open). */
export function roundCounts(t: Pick<TournamentRow, 'leagueRounds'>, participants: number) {
  const n = Math.max(RULES.minParticipants, participants);
  return { league: t.leagueRounds ?? defaultLeagueRounds(n), knockout: knockoutRounds(qualifierCount(n)) };
}

export function planFor(t: Pick<TournamentRow, 'leagueRounds' | 'startsAt' | 'settings'>, participants: number) {
  const r = roundCounts(t, participants);
  return planSessions({
    startsAt: t.startsAt.getTime(),
    leagueRounds: r.league,
    knockoutRounds: r.knockout,
    sessionMinutes: t.settings.sessionMinutes,
    tiebreakReserveMinutes: t.settings.tiebreakReserveMinutes,
    breakBeforeKnockoutMinutes: t.settings.breakBeforeKnockoutMinutes ?? RULES.knockoutBreakMinutes,
    roundGapMinutes: t.settings.roundGapMinutes ?? RULES.roundGapMinutes,
    gameGapMinutes: t.settings.gameGapMinutes ?? RULES.gameGapMinutes,
  });
}

async function lockTournament(tx: Tx, id: string): Promise<TournamentRow> {
  const [t] = await tx.select().from(tournaments).where(eq(tournaments.id, id)).for('update');
  if (!t) throw new DomainError(404, 'not_found', 'Tournament not found');
  return t;
}

function requireStatus(t: TournamentRow, ...allowed: TournamentStatus[]) {
  if (!allowed.includes(t.status)) {
    throw new DomainError(409, 'invalid_status', `Tournament is ${t.status.replace('_', ' ')}`, { status: t.status });
  }
}

// ---------- admin ----------

export async function createTournament(db: Db, adminId: string, input: CreateTournamentInput) {
  return db.transaction(async (tx) => {
    const [t] = await tx.insert(tournaments).values({
      name: input.name,
      description: input.description,
      maxParticipants: input.maxParticipants,
      leagueRounds: input.leagueRounds ?? null,
      registrationClosesAt: new Date(input.registrationClosesAt),
      startsAt: new Date(input.startsAt),
      settings: settingsFor(input.timeControl),
      createdBy: adminId,
    }).returning();
    await audit(tx, adminId, 'tournament.create', 'Created tournament', { tournamentId: t.id, name: t.name });
    return t;
  });
}

export interface TournamentPatch {
  name?: string;
  description?: string | null;
  registrationClosesAt?: string;
  startsAt?: string;
  maxParticipants?: number;
  leagueRounds?: number | null;
  timeControl?: { minutes: number; increment: number };
  reason?: string;
}

/**
 * Schedule-affecting fields can change only in draft, because opening
 * registration reserves sessions in players' calendars. Name and
 * description can change until the tournament ends.
 */
export async function updateTournament(db: Db, adminId: string, id: string, patch: TournamentPatch) {
  return db.transaction(async (tx) => {
    const t = await lockTournament(tx, id);
    const { reason, timeControl, ...fields } = patch;
    const scheduleFields = ['registrationClosesAt', 'startsAt', 'maxParticipants', 'leagueRounds'] as const;
    if (timeControl) requireStatus(t, 'draft');
    if (scheduleFields.some((f) => fields[f] !== undefined)) requireStatus(t, 'draft');
    else requireStatus(t, 'draft', 'registration_open', 'registration_closed', 'league', 'knockout', 'suspended');
    const next = {
      ...fields,
      settings: timeControl ? settingsFor(timeControl) : undefined,
      registrationClosesAt: fields.registrationClosesAt ? new Date(fields.registrationClosesAt) : undefined,
      startsAt: fields.startsAt ? new Date(fields.startsAt) : undefined,
    };
    const closes = next.registrationClosesAt ?? t.registrationClosesAt;
    const starts = next.startsAt ?? t.startsAt;
    if (closes >= starts) throw new DomainError(400, 'invalid', 'Registration must close before the tournament starts');
    const [updated] = await tx.update(tournaments).set({ ...next, updatedAt: new Date() }).where(eq(tournaments.id, id)).returning();
    await audit(tx, adminId, 'tournament.update', reason ?? '', { tournamentId: id, changes: { ...fields, timeControl } });
    return updated;
  });
}

/** Opening registration lays out and stores every session the tournament could need. */
export async function openRegistration(db: Db, adminId: string, id: string, reason: string) {
  return db.transaction(async (tx) => {
    const t = await lockTournament(tx, id);
    requireStatus(t, 'draft');
    if (t.registrationClosesAt.getTime() <= Date.now()) throw new DomainError(409, 'closes_in_past', 'Registration close time has passed');
    await createRoundsAndSessions(tx, t, planFor(t, t.maxParticipants));
    const [updated] = await tx.update(tournaments).set({ status: 'registration_open', updatedAt: new Date() }).where(eq(tournaments.id, id)).returning();
    await audit(tx, adminId, 'tournament.open_registration', reason, { tournamentId: id });
    return updated;
  });
}

async function createRoundsAndSessions(tx: Tx, t: TournamentRow, plan: ReturnType<typeof planFor>) {
  await tx.delete(tournamentRounds).where(eq(tournamentRounds.tournamentId, t.id));
  const roundKeys = [...new Map(plan.map((s) => [`${s.type}:${s.round}`, s])).values()];
  const rounds = await tx.insert(tournamentRounds)
    .values(roundKeys.map((s) => ({ tournamentId: t.id, type: s.type, roundNumber: s.round })))
    .returning();
  const roundId = new Map(rounds.map((r) => [`${r.type}:${r.roundNumber}`, r.id]));
  await tx.insert(sessions).values(plan.map((s) => ({
    tournamentId: t.id,
    roundId: roundId.get(`${s.type}:${s.round}`)!,
    slot: s.slot,
    startsAt: new Date(s.start),
    endsAt: new Date(s.end),
  })));
}

/**
 * Lock the participant list. Session times never move once registration
 * has opened, so players' other commitments stay valid. Surplus rounds are
 * dropped: the last league rounds and the earliest knockout rounds.
 */
export async function closeRegistration(db: Db, adminId: string, id: string, reason: string) {
  return db.transaction(async (tx) => {
    const t = await lockTournament(tx, id);
    requireStatus(t, 'registration_open');
    const [{ n }] = await tx.select({ n: count() }).from(registrations)
      .where(and(eq(registrations.tournamentId, id), eq(registrations.status, 'registered')));
    const startable = canStart(n);
    let leagueRounds = t.leagueRounds;
    if (startable) {
      const want = roundCounts(t, n);
      leagueRounds = want.league;
      const rounds = await tx.select().from(tournamentRounds).where(eq(tournamentRounds.tournamentId, id));
      const league = rounds.filter((r) => r.type === 'league');
      const ko = rounds.filter((r) => r.type === 'knockout').sort((a, b) => a.roundNumber - b.roundNumber);
      const dropKo = ko.slice(0, Math.max(0, ko.length - want.knockout));
      const drop = [...league.filter((r) => r.roundNumber > want.league), ...dropKo].map((r) => r.id);
      if (drop.length) await tx.delete(tournamentRounds).where(inArray(tournamentRounds.id, drop));
      // Renumber the remaining knockout rounds from 1.
      const keep = ko.slice(dropKo.length);
      for (const [i, r] of keep.entries()) {
        if (r.roundNumber !== i + 1) {
          await tx.update(tournamentRounds).set({ roundNumber: -(i + 1) }).where(eq(tournamentRounds.id, r.id));
        }
      }
      await tx.update(tournamentRounds).set({ roundNumber: sql`-${tournamentRounds.roundNumber}` })
        .where(and(eq(tournamentRounds.tournamentId, id), sql`${tournamentRounds.roundNumber} < 0`));
    }
    const [updated] = await tx.update(tournaments)
      .set({ status: 'registration_closed', leagueRounds, updatedAt: new Date() })
      .where(eq(tournaments.id, id)).returning();
    await audit(tx, adminId, 'tournament.close_registration', reason, { tournamentId: id, participants: n, canStart: startable });
    return { tournament: updated, participants: n, canStart: startable };
  });
}

export async function cancelTournament(db: Db, adminId: string, id: string, reason: string) {
  return db.transaction(async (tx) => {
    const t = await lockTournament(tx, id);
    requireStatus(t, 'draft', 'registration_open', 'registration_closed', 'league', 'knockout', 'suspended');
    await tx.update(reservations).set({ status: 'released' }).where(eq(reservations.tournamentId, id));
    // Games not yet started are called off; live ones are stopped by the runner on its next tick.
    const scheduled = tx.select({ id: games.id }).from(games)
      .innerJoin(pairings, eq(pairings.id, games.pairingId))
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .where(and(eq(tournamentRounds.tournamentId, id), eq(games.status, 'scheduled')));
    await tx.update(games).set({ status: 'aborted', termination: 'admin_decision', endedAt: new Date() }).where(inArray(games.id, scheduled));
    const [updated] = await tx.update(tournaments).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(tournaments.id, id)).returning();
    await audit(tx, adminId, 'tournament.cancel', reason, { tournamentId: id, previousStatus: t.status });
    return updated;
  });
}

/**
 * Move the session starting at `from`, and every later session of the
 * tournament, earlier so that it starts at `to`. Gaps between sessions stay
 * the same; scheduled games in those sessions move with them. Times only
 * ever move earlier. Returns how far they moved, in ms.
 */
export async function pullForward(tx: Tx, tournamentId: string, from: Date, to: Date) {
  const shiftMs = from.getTime() - to.getTime();
  if (shiftMs <= 0) return 0;
  const shift = sql`make_interval(secs => ${shiftMs / 1000})`;
  await tx.update(sessions).set({ startsAt: sql`${sessions.startsAt} - ${shift}`, endsAt: sql`${sessions.endsAt} - ${shift}` })
    .where(and(eq(sessions.tournamentId, tournamentId), sql`${sessions.startsAt} >= ${from.toISOString()}`));
  const tournamentGames = tx.select({ id: games.id }).from(games)
    .innerJoin(pairings, eq(pairings.id, games.pairingId))
    .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
    .where(eq(tournamentRounds.tournamentId, tournamentId));
  await tx.update(games).set({ scheduledStart: sql`${games.scheduledStart} - ${shift}` })
    .where(and(inArray(games.id, tournamentGames), eq(games.status, 'scheduled'), sql`${games.scheduledStart} >= ${from.toISOString()}`));
  return shiftMs;
}

/**
 * Re-time the reserved sessions of tournaments whose registration is still
 * open, after the scheduling rules change (gaps between rounds and games).
 * Sessions keep their ids, so players' reservations stay attached. Safe to
 * run at every start: it changes nothing once times match.
 */
export async function relayoutOpenTournaments(db: Db) {
  const open = await db.select().from(tournaments).where(inArray(tournaments.status, ['draft', 'registration_open']));
  let changed = 0;
  for (const t0 of open) {
    await db.transaction(async (tx) => {
      const t = await lockTournament(tx, t0.id);
      if (t.status !== 'draft' && t.status !== 'registration_open') return;
      const settings = { ...t.settings };
      // Not started yet: adopt the current gaps.
      if (settings.roundGapMinutes !== RULES.roundGapMinutes || settings.gameGapMinutes !== RULES.gameGapMinutes || settings.breakBeforeKnockoutMinutes !== RULES.knockoutBreakMinutes) {
        settings.roundGapMinutes = RULES.roundGapMinutes;
        settings.gameGapMinutes = RULES.gameGapMinutes;
        settings.breakBeforeKnockoutMinutes = RULES.knockoutBreakMinutes;
        await tx.update(tournaments).set({ settings }).where(eq(tournaments.id, t.id));
      }
      if (t.status === 'draft') return;
      const plan = planFor({ ...t, settings }, t.maxParticipants);
      const rows = await tx.select({ id: sessions.id, slot: sessions.slot, startsAt: sessions.startsAt, endsAt: sessions.endsAt, type: tournamentRounds.type, round: tournamentRounds.roundNumber })
        .from(sessions).innerJoin(tournamentRounds, eq(tournamentRounds.id, sessions.roundId))
        .where(eq(sessions.tournamentId, t.id));
      const want = new Map(plan.map((p) => [`${p.type}:${p.round}:${p.slot}`, p]));
      // Only re-time when the layout matches; otherwise leave it alone.
      if (rows.length !== plan.length || rows.some((r) => !want.has(`${r.type}:${r.round}:${r.slot}`))) return;
      for (const r of rows) {
        const p = want.get(`${r.type}:${r.round}:${r.slot}`)!;
        if (r.startsAt.getTime() === p.start && r.endsAt.getTime() === p.end) continue;
        await tx.update(sessions).set({ startsAt: new Date(p.start), endsAt: new Date(p.end) }).where(eq(sessions.id, r.id));
        changed++;
      }
    });
  }
  return changed;
}

/** How soon a brought-forward round starts, so players can get to the board. */
export const BRING_FORWARD_LEAD_MS = 5 * 60_000;

/**
 * Bring the rest of a running tournament forward: the next session starts
 * five minutes from now, and every later session moves up by the same
 * amount, so the gaps between them stay the same. Only allowed between
 * games (nothing in play), and times only ever move earlier.
 */
export async function bringForward(db: Db, adminId: string, id: string, reason: string, now = Date.now()) {
  return db.transaction(async (tx) => {
    const t = await lockTournament(tx, id);
    requireStatus(t, 'league', 'knockout');
    const tournamentGames = tx.select({ id: games.id }).from(games)
      .innerJoin(pairings, eq(pairings.id, games.pairingId))
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .where(eq(tournamentRounds.tournamentId, id));
    const [{ live }] = await tx.select({ live: count() }).from(games)
      .where(and(inArray(games.id, tournamentGames), eq(games.status, 'in_progress')));
    if (live > 0) throw new DomainError(409, 'game_in_progress', 'Wait until the games being played have finished');
    const target = now + BRING_FORWARD_LEAD_MS;
    const [next] = await tx.select().from(sessions)
      .where(and(eq(sessions.tournamentId, id), sql`${sessions.startsAt} > ${new Date(target).toISOString()}`))
      .orderBy(asc(sessions.startsAt)).limit(1);
    if (!next) throw new DomainError(409, 'nothing_to_move', 'The next game already starts within five minutes');
    const shiftMs = await pullForward(tx, id, next.startsAt, new Date(target));
    const minutes = Math.round(shiftMs / 60_000);
    await audit(tx, adminId, 'tournament.bring_forward', reason, { tournamentId: id, minutes, nextStartsAt: new Date(target).toISOString() });
    return { minutes, nextStartsAt: new Date(target).toISOString() };
  });
}

/**
 * Delete a tournament and everything in it (rounds, sessions, games,
 * registrations, fair-play reports). A running tournament must be
 * cancelled first, and no game may still be in play. The audit log keeps
 * a record of what was deleted.
 */
export async function deleteTournament(db: Db, adminId: string, id: string, reason: string) {
  return db.transaction(async (tx) => {
    const t = await lockTournament(tx, id);
    if (['league', 'knockout', 'suspended'].includes(t.status)) {
      throw new DomainError(409, 'still_running', 'Cancel the tournament before deleting it');
    }
    const gs = await tx.select({ id: games.id, status: games.status }).from(games)
      .innerJoin(pairings, eq(pairings.id, games.pairingId))
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .where(eq(tournamentRounds.tournamentId, id));
    if (gs.some((g) => g.status === 'in_progress')) throw new DomainError(409, 'game_in_progress', 'A game in this tournament is still being played');
    const ids = gs.map((g) => g.id);
    if (ids.length) {
      const reports = await tx.select({ id: schema.fairPlayReports.id }).from(schema.fairPlayReports).where(inArray(schema.fairPlayReports.gameId, ids));
      if (reports.length) {
        await tx.delete(schema.appeals).where(inArray(schema.appeals.reportId, reports.map((r) => r.id)));
        await tx.delete(schema.fairPlayReports).where(inArray(schema.fairPlayReports.id, reports.map((r) => r.id)));
      }
      await tx.delete(games).where(inArray(games.id, ids));
    }
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(registrations).where(eq(registrations.tournamentId, id));
    await tx.delete(tournaments).where(eq(tournaments.id, id));
    await audit(tx, adminId, 'tournament.delete', reason, { tournamentId: id, name: t.name, status: t.status, registrations: n, games: ids.length });
    return { id, deleted: true };
  });
}

// ---------- players ----------

/**
 * Register a player (spec §3A): registration open, before the close time,
 * not full, not already registered, and no clash (with the 10-minute
 * buffer) with sessions they hold in other tournaments.
 */
export async function register(db: Db, playerId: string, id: string) {
  return db.transaction(async (tx) => {
    // Lock the player first, then the tournament: serialises a player's registrations
    // (so two parallel sign-ups can't both pass the conflict check) and the seat count.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, playerId)).for('update');
    const t = await lockTournament(tx, id);
    requireStatus(t, 'registration_open');
    if (t.registrationClosesAt.getTime() <= Date.now()) throw new DomainError(409, 'registration_closed', 'Registration has closed');

    const [existing] = await tx.select().from(registrations)
      .where(and(eq(registrations.tournamentId, id), eq(registrations.playerId, playerId)));
    if (existing?.status === 'registered') throw new DomainError(409, 'already_registered', 'You are already registered');
    if (existing?.status === 'disqualified') throw new DomainError(403, 'disqualified', 'You were disqualified from this tournament');

    const [{ n }] = await tx.select({ n: count() }).from(registrations)
      .where(and(eq(registrations.tournamentId, id), eq(registrations.status, 'registered')));
    if (n >= t.maxParticipants) throw new DomainError(409, 'full', 'This tournament is full');

    const mine = await tx
      .select({ start: sessions.startsAt, end: sessions.endsAt, tournamentId: sessions.tournamentId, name: tournaments.name })
      .from(reservations)
      .innerJoin(sessions, eq(sessions.id, reservations.sessionId))
      .innerJoin(tournaments, eq(tournaments.id, sessions.tournamentId))
      .where(and(eq(reservations.playerId, playerId), ne(reservations.status, 'released'), ne(reservations.tournamentId, id)));
    const theirs = await tx
      .select({ id: sessions.id, start: sessions.startsAt, end: sessions.endsAt, type: tournamentRounds.type })
      .from(sessions)
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, sessions.roundId))
      .where(eq(sessions.tournamentId, id));
    const toMs = <T extends { start: Date; end: Date }>(x: T) => ({ ...x, start: x.start.getTime(), end: x.end.getTime() });
    const conflicts = findConflicts(mine.map(toMs), theirs.map(toMs), t.settings.bufferMinutes * 60_000);
    if (conflicts.length) {
      const first = conflicts[0][0];
      throw new DomainError(409, 'schedule_conflict', `This clashes with your sessions in ${first.name}`, {
        conflicts: conflicts.slice(0, 5).map(([e, c]) => ({
          tournamentId: e.tournamentId, tournament: e.name,
          existing: { start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString() },
          requested: { start: new Date(c.start).toISOString(), end: new Date(c.end).toISOString() },
        })),
      });
    }

    if (existing) await tx.update(registrations).set({ status: 'registered', registeredAt: new Date() }).where(eq(registrations.id, existing.id));
    else await tx.insert(registrations).values({ tournamentId: id, playerId });
    if (theirs.length) {
      await tx.insert(reservations).values(theirs.map((s) => ({
        playerId, tournamentId: id, sessionId: s.id,
        // Knockout sessions are held for everyone who could qualify (spec §10).
        status: s.type === 'knockout' ? ('provisional' as const) : ('confirmed' as const),
      })));
    }
    return { registered: true };
  });
}

export async function withdraw(db: Db, playerId: string, id: string) {
  return db.transaction(async (tx) => {
    const t = await lockTournament(tx, id);
    requireStatus(t, 'registration_open');
    const res = await tx.update(registrations).set({ status: 'withdrawn' })
      .where(and(eq(registrations.tournamentId, id), eq(registrations.playerId, playerId), eq(registrations.status, 'registered')))
      .returning();
    if (!res.length) throw new DomainError(409, 'not_registered', 'You are not registered');
    await tx.delete(reservations).where(and(eq(reservations.tournamentId, id), eq(reservations.playerId, playerId)));
    return { registered: false };
  });
}

// ---------- reads ----------

// Drizzle writes a column in a one-table select without its table name, and inside
// these subqueries a bare "id" would mean r.id. Name the outer table explicitly.
const outerId = sql.raw('"tournaments"."id"');
const registeredCount = sql<number>`(select count(*)::int from ${registrations} r where r.tournament_id = ${outerId} and r.status = 'registered')`;

/** Once games begin, names appear in pairings and standings anyway; before that only admins see who entered. */
const STARTED = new Set(['league', 'knockout', 'completed', 'suspended']);

/**
 * Who registered, and how many, is for admins only (Richie, 2026-12-22). Others get
 * `registered: null` and only learn whether the field is full.
 */
export async function listTournaments(db: Db, opts: { includeDrafts: boolean; playerId?: string; isAdmin?: boolean }) {
  const rows = await db
    .select({
      id: tournaments.id, name: tournaments.name, status: tournaments.status,
      startsAt: tournaments.startsAt, registrationClosesAt: tournaments.registrationClosesAt,
      maxParticipants: tournaments.maxParticipants, leagueRounds: tournaments.leagueRounds,
      timeControl: sql<TimeControl>`${tournaments.settings}->'timeControl'`,
      registered: registeredCount,
      isRegistered: opts.playerId
        ? sql<boolean>`exists(select 1 from ${registrations} r where r.tournament_id = ${outerId} and r.player_id = ${opts.playerId} and r.status = 'registered')`
        : sql<boolean>`false`,
    })
    .from(tournaments)
    .where(opts.includeDrafts ? undefined : ne(tournaments.status, 'draft'))
    .orderBy(asc(tournaments.startsAt));
  return rows.map((r) => ({ ...r, full: r.registered >= r.maxParticipants, registered: opts.isAdmin ? r.registered : null }));
}

export async function getTournament(db: Db, id: string, opts: { includeDrafts: boolean; playerId?: string; isAdmin?: boolean }) {
  const [t] = await db.select().from(tournaments).where(eq(tournaments.id, id));
  if (!t || (t.status === 'draft' && !opts.includeDrafts)) throw new DomainError(404, 'not_found', 'Tournament not found');
  const sched = await db
    .select({ type: tournamentRounds.type, round: tournamentRounds.roundNumber, slot: sessions.slot, startsAt: sessions.startsAt, endsAt: sessions.endsAt })
    .from(sessions)
    .innerJoin(tournamentRounds, eq(tournamentRounds.id, sessions.roundId))
    .where(eq(sessions.tournamentId, id))
    .orderBy(asc(sessions.startsAt));
  const players = await db
    .select({ id: users.id, username: users.username })
    .from(registrations)
    .innerJoin(users, eq(users.id, registrations.playerId))
    .where(and(eq(registrations.tournamentId, id), eq(registrations.status, 'registered')))
    .orderBy(asc(registrations.registeredAt));
  // Draft tournaments have no stored sessions yet; show the provisional plan.
  const schedule = sched.length
    ? sched
    : planFor(t, t.maxParticipants).map((s) => ({ type: s.type, round: s.round, slot: s.slot, startsAt: new Date(s.start), endsAt: new Date(s.end) }));
  return {
    ...t,
    timeControl: t.settings.timeControl,
    registered: opts.isAdmin ? players.length : null,
    full: players.length >= t.maxParticipants,
    isRegistered: !!opts.playerId && players.some((p) => p.id === opts.playerId),
    // Non-admins get names only once the games (which show them anyway) have begun.
    players: opts.isAdmin || STARTED.has(t.status) ? players : [],
    schedule,
    ...(await progress(db, id)),
  };
}

/** Standings plus every published round with its pairings and games (public data). */
async function progress(db: Db, tournamentId: string) {
  const table = await db
    .select({
      playerId: standings.playerId, username: users.username, points: standings.points, gamesPlayed: standings.gamesPlayed,
      hadBye: standings.hadBye, tiebreaks: standings.tiebreaks, rank: standings.rank, qualified: standings.qualified,
    })
    .from(standings)
    .innerJoin(users, eq(users.id, standings.playerId))
    .where(eq(standings.tournamentId, tournamentId))
    .orderBy(asc(standings.rank));
  const roundRows = await db.select().from(tournamentRounds)
    .where(eq(tournamentRounds.tournamentId, tournamentId))
    .orderBy(asc(tournamentRounds.type), asc(tournamentRounds.roundNumber));
  const roundIds = roundRows.map((r) => r.id);
  const pairingRows = roundIds.length
    ? await db.select().from(pairings).where(inArray(pairings.roundId, roundIds)).orderBy(asc(pairings.boardNumber))
    : [];
  const pairingIds = pairingRows.map((p) => p.id);
  const gameRows = pairingIds.length
    ? await db
      .select({
        id: games.id, pairingId: games.pairingId, gameNumber: games.gameNumber, kind: games.kind, status: games.status,
        result: games.result, whitePlayerId: games.whitePlayerId, blackPlayerId: games.blackPlayerId, scheduledStart: games.scheduledStart,
      })
      .from(games).where(inArray(games.pairingId, pairingIds)).orderBy(asc(games.gameNumber))
    : [];
  const rounds = roundRows
    .filter((r) => r.pairingsPublishedAt)
    .map((r) => ({
      type: r.type,
      round: r.roundNumber,
      completed: !!r.completedAt,
      pairings: pairingRows.filter((p) => p.roundId === r.id).map((p) => ({
        id: p.id, board: p.boardNumber, whitePlayerId: p.whitePlayerId, blackPlayerId: p.blackPlayerId,
        status: p.status, winnerId: p.winnerId,
        games: gameRows.filter((g) => g.pairingId === p.id),
      })),
    }));
  // league sorts before knockout alphabetically, which is also play order.
  return { standings: table, rounds };
}
