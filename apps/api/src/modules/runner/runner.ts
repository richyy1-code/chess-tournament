import { and, asc, eq, inArray, lte, ne, sql } from 'drizzle-orm';
import { schema, type Db } from '@ct/database';
import { RULES, type GameResult } from '@ct/shared-types';
import {
  canStart, computeStandings, firstRoundMatchups, matchupState, nextRoundMatchups, pairSwissRound, qualifierCount,
  type LeagueGame, type MatchGame,
} from '@ct/tournament-engine';
import { audit } from '../audit/audit.ts';
import { cancelTournament, closeRegistration, gapsFor, pullForward } from '../tournaments/tournaments.service.ts';
import type { GameHub } from '../games/hub.ts';

const { tournaments, tournamentRounds, sessions, registrations, pairings, games, standings, reservations, users } = schema;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type T = typeof tournaments.$inferSelect;
type Round = typeof tournamentRounds.$inferSelect;

const SYSTEM = 'Automatic (tournament runner)';

/** Both players were away when the reconnection window ran out. */
export const isDoubleForfeit = (g: { status: string | null; termination: string | null }) => g.status === 'aborted' && g.termination === 'abandoned';
/** A game created after its slot has begun starts this long from now, so players can get to the board. */
export const LATE_START_LEAD_MS = 3 * 60_000;
/** The pause between the last league game and the first knockout game (spec: 10-minute break). */
export const KNOCKOUT_BREAK_MS = RULES.knockoutBreakMinutes * 60_000;

/**
 * Drives every tournament through its lifecycle from the database alone,
 * so it is safe to run repeatedly and after a restart (spec §11: a
 * tournament runs without manual intervention):
 *
 * - closes registration at the deadline, cancels if fewer than 4 at the start
 * - publishes league pairings ahead of each session, starts games on time
 * - updates standings, selects qualifiers, releases non-qualifiers' holds
 * - runs knockout matchups game by game, including Armageddon
 * - crowns the champion and releases remaining reservations
 */
export class TournamentRunner {
  private db: Db;
  private hub: GameHub;
  private now: () => number;
  private rng: () => number;
  private running: Promise<void> | null = null;
  private again = false;
  private timer?: NodeJS.Timeout;
  private only?: () => string[];

  /** `only` limits the runner to some tournaments (tests share one database). */
  constructor(db: Db, hub: GameHub, opts: { now?: () => number; rng?: () => number; only?: () => string[] } = {}) {
    this.db = db;
    this.hub = hub;
    this.only = opts.only;
    this.now = opts.now ?? Date.now;
    this.rng = opts.rng ?? Math.random;
  }

  /** Tick every `ms` (default 5 s). Game endings also call tick() directly. */
  startLoop(ms = 5000) {
    this.timer = setInterval(() => void this.tick().catch((e) => console.error('runner tick failed', e)), ms);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
  }

  /** Advance every active tournament as far as the clock allows. Calls never overlap. */
  tick(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.pass();
        } while (this.again);
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private async pass() {
    const now = new Date(this.now());
    const active = await this.db.select().from(tournaments)
      .where(inArray(tournaments.status, ['registration_open', 'registration_closed', 'league', 'knockout']));
    const only = this.only?.();
    for (const t of active) {
      if (only && !only.includes(t.id)) continue;
      try {
        await this.advance(t, now);
      } catch (e) {
        console.error(`runner: tournament ${t.id} failed to advance`, e);
      }
    }
    await this.abortCancelledGames();
    await this.startDueGames(now);
  }

  private async advance(t: T, now: Date) {
    if (t.status === 'registration_open' && t.registrationClosesAt <= now) {
      await closeRegistration(this.db, t.createdBy, t.id, `${SYSTEM}: registration deadline`);
      this.again = true;
      return;
    }
    if (t.status === 'registration_closed') {
      const n = await this.participantCount(t.id);
      if (!canStart(n)) {
        if (t.startsAt <= now) await cancelTournament(this.db, t.createdBy, t.id, `${SYSTEM}: fewer than ${RULES.minParticipants} participants at the start time`);
        return;
      }
      // Publish round 1 pairings straight away so players see them before the session.
      await this.db.transaction(async (tx) => {
        await tx.update(tournaments).set({ status: 'league', updatedAt: now }).where(and(eq(tournaments.id, t.id), eq(tournaments.status, 'registration_closed')));
        await this.ensureStandingsRows(tx, t.id);
      });
      this.again = true;
      return;
    }
    if (t.status === 'league') return this.advanceLeague(t, now);
    if (t.status === 'knockout') return this.advanceKnockout(t, now);
  }

  // ---------- league ----------

  private async advanceLeague(t: T, now: Date) {
    const rounds = (await this.rounds(t.id)).filter((r) => r.type === 'league');
    for (const r of rounds) {
      if (r.completedAt) continue;
      if (!r.pairingsPublishedAt) {
        if ((await this.players(this.db, t.id)).length < 2) {
          // Disqualifications left nobody to pair: the tournament ends here.
          await this.endEarly(t, now);
          return;
        }
        await this.publishLeagueRound(t, r);
        this.again = true;
        return;
      }
      if (!(await this.roundFinished(r.id))) return; // wait for games
      await this.db.transaction(async (tx) => {
        await tx.update(tournamentRounds).set({ completedAt: now }).where(eq(tournamentRounds.id, r.id));
        await this.recomputeStandings(tx, t.id);
      });
      this.again = true;
      return;
    }
    // League over: qualify and move to the knockout.
    await this.startKnockout(t, now);
    this.again = true;
  }

  private async publishLeagueRound(t: T, r: Round) {
    await this.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(tournamentRounds).where(eq(tournamentRounds.id, r.id)).for('update');
      if (locked.pairingsPublishedAt) return;
      const players = await this.players(tx, t.id);
      const history = await this.leagueHistory(tx, t.id);
      const pairs = pairSwissRound(players, history, r.roundNumber);
      const [session] = await tx.select().from(sessions).where(eq(sessions.roundId, r.id));
      // Rounds are published only once the previous round is over, so the
      // league never overlaps itself. Round 1 starts on time (or a few
      // minutes from now if it's late). Later rounds start the round gap
      // after the previous round's last game: sooner than planned if it
      // finished early (the rest of the schedule moves up too).
      const start = r.roundNumber === 1
        ? this.startTime(session.startsAt, LATE_START_LEAD_MS)
        : await this.roundStart(tx, t, session.startsAt, gapsFor(t).roundGapMs);
      for (const p of pairs) {
        const [row] = await tx.insert(pairings).values({
          roundId: r.id, boardNumber: p.board, whitePlayerId: p.white, blackPlayerId: p.black,
          status: p.black ? 'scheduled' : 'bye', winnerId: p.black ? null : p.white,
        }).returning();
        if (p.black) {
          await tx.insert(games).values({
            pairingId: row.id, sessionId: session.id, gameNumber: 1, kind: 'league', timeControl: t.settings.timeControl,
            whitePlayerId: p.white, blackPlayerId: p.black, whiteMs: t.settings.timeControl.white * 1000, blackMs: t.settings.timeControl.black * 1000,
            scheduledStart: start,
          });
        }
      }
      await tx.update(tournamentRounds).set({ pairingsPublishedAt: new Date(this.now()) }).where(eq(tournamentRounds.id, r.id));
    });
  }

  private async leagueHistory(tx: Tx | Db, tournamentId: string): Promise<LeagueGame[]> {
    const rows = await tx
      .select({ round: tournamentRounds.roundNumber, white: pairings.whitePlayerId, black: pairings.blackPlayerId, result: games.result, status: games.status, termination: games.termination })
      .from(pairings)
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .leftJoin(games, eq(games.pairingId, pairings.id))
      .where(and(eq(tournamentRounds.tournamentId, tournamentId), eq(tournamentRounds.type, 'league')));
    // A league game neither player turned up for (or both left) is a double forfeit: a loss for both.
    return rows.map((r) => ({
      round: r.round, white: r.white, black: r.black,
      result: (r.status === 'completed' ? r.result : '*') as GameResult,
      doubleForfeit: isDoubleForfeit(r),
    }));
  }

  private async recomputeStandings(tx: Tx, tournamentId: string) {
    const players = await this.players(tx, tournamentId);
    const table = computeStandings(players, await this.leagueHistory(tx, tournamentId));
    for (const s of table) {
      await tx.insert(standings).values({
        tournamentId, playerId: s.id, points: s.points, gamesPlayed: s.gamesPlayed, hadBye: s.hadBye, rank: s.rank,
        tiebreaks: { buchholz: s.buchholz, sonnebornBerger: s.sonnebornBerger, wins: s.wins },
      }).onConflictDoUpdate({
        target: [standings.tournamentId, standings.playerId],
        set: { points: s.points, gamesPlayed: s.gamesPlayed, hadBye: s.hadBye, rank: s.rank, tiebreaks: { buchholz: s.buchholz, sonnebornBerger: s.sonnebornBerger, wins: s.wins }, updatedAt: new Date(this.now()) },
      });
    }
    return table;
  }

  private async ensureStandingsRows(tx: Tx, tournamentId: string) {
    const players = await this.players(tx, tournamentId);
    if (players.length) await tx.insert(standings).values(players.map((p) => ({ tournamentId, playerId: p.id }))).onConflictDoNothing();
  }

  // ---------- knockout ----------

  private async startKnockout(t: T, now: Date) {
    await this.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(tournaments).where(eq(tournaments.id, t.id)).for('update');
      if (locked.status !== 'league') return;
      const table = await this.recomputeStandings(tx, t.id);
      if (table.length < 2) {
        await this.finishTournament(tx, t, now, table[0]?.id ?? null, `${SYSTEM}: fewer than two players left after the league`);
        return;
      }
      // Normally Q = 4, 8, ...; if disqualifications left 2 or 3 players, the top 2 play a final.
      const q = table.length >= RULES.minParticipants ? qualifierCount(table.length) : 2;
      const qualifiers = table.slice(0, q).map((s) => s.id);
      await tx.update(standings).set({ qualified: true }).where(and(eq(standings.tournamentId, t.id), inArray(standings.playerId, qualifiers)));
      // Spec §10: release non-qualifiers' provisional knockout holds; confirm qualifiers'.
      await tx.update(reservations).set({ status: 'released' })
        .where(and(eq(reservations.tournamentId, t.id), eq(reservations.status, 'provisional'), sql`${reservations.playerId} not in (${sql.join(qualifiers.map((id) => sql`${id}`), sql`, `)})`));
      await tx.update(reservations).set({ status: 'confirmed' })
        .where(and(eq(reservations.tournamentId, t.id), eq(reservations.status, 'provisional')));
      await tx.update(tournaments).set({ status: 'knockout', updatedAt: now }).where(eq(tournaments.id, t.id));
      await audit(tx, t.createdBy, 'tournament.knockout_start', `${SYSTEM}: league complete`, { tournamentId: t.id, qualifiers });
      const ko1 = (await this.rounds(t.id, tx)).find((r) => r.type === 'knockout' && r.roundNumber === 1)!;
      // The knockout never starts until every league game is over, and
      // there is always the full break after the last one.
      await this.createMatchups(tx, t, ko1, firstRoundMatchups(qualifiers), gapsFor(t).knockoutBreakMs);
    });
  }

  /**
   * A new knockout round: every first game starts `gap` from now (the
   * 10-minute break after the league, otherwise the 1-minute round gap),
   * moving the schedule up if it can.
   */
  private async createMatchups(tx: Tx, t: T, round: Round, list: { slot: number; playerA: string; playerB: string }[], gap = gapsFor(t).roundGapMs) {
    const [first] = await tx.select().from(sessions).where(and(eq(sessions.roundId, round.id), eq(sessions.slot, 1)));
    const start = await this.roundStart(tx, t, first.startsAt, gap);
    for (const m of list) {
      const [p] = await tx.insert(pairings).values({ roundId: round.id, boardNumber: m.slot, whitePlayerId: m.playerA, blackPlayerId: m.playerB }).returning();
      await this.createKnockoutGame(tx, t, round, p.id, 1, m.playerA, m.playerB, 'knockout', start);
    }
    await tx.update(tournamentRounds).set({ pairingsPublishedAt: new Date(this.now()) }).where(eq(tournamentRounds.id, round.id));
  }

  /**
   * A knockout game. The first game of a match starts at `start` (the round
   * start); the next game of a match starts the game gap (1 minute) after
   * the previous one ended, so a match never waits for the rest of the round.
   */
  private async createKnockoutGame(tx: Tx, t: T, round: Round, pairingId: string, gameNumber: number, white: string, black: string, kind: 'knockout' | 'armageddon', start?: Date) {
    const slot = kind === 'armageddon' ? 4 : gameNumber;
    const [session] = await tx.select().from(sessions).where(and(eq(sessions.roundId, round.id), eq(sessions.slot, slot)));
    const tc = kind === 'armageddon' ? (t.settings.armageddon ?? RULES.armageddon) : t.settings.timeControl;
    if (!start) start = new Date(this.now() + gapsFor(t).gameGapMs);
    await tx.insert(games).values({
      pairingId, sessionId: session.id, gameNumber, kind, timeControl: tc, whitePlayerId: white, blackPlayerId: black,
      whiteMs: tc.white * 1000, blackMs: tc.black * 1000, scheduledStart: start,
    });
  }

  private async advanceKnockout(t: T, now: Date) {
    const rounds = (await this.rounds(t.id)).filter((r) => r.type === 'knockout');
    const current = rounds.find((r) => !r.completedAt);
    if (!current) return;
    let allDecided = true;
    await this.db.transaction(async (tx) => {
      await tx.select().from(tournamentRounds).where(eq(tournamentRounds.id, current.id)).for('update');
      const ps = await tx.select().from(pairings).where(eq(pairings.roundId, current.id)).orderBy(asc(pairings.boardNumber));
      for (const p of ps) {
        if (p.winnerId) continue;
        const gs = await tx.select().from(games).where(eq(games.pairingId, p.id)).orderBy(asc(games.gameNumber));
        if (gs.some((g) => g.status !== 'completed' && g.status !== 'aborted')) { allDecided = false; continue; }
        if (gs.some((g) => g.status === 'aborted')) { allDecided = false; continue; } // needs an admin decision
        const regular: MatchGame[] = gs.filter((g) => g.kind === 'knockout').map((g) => ({ white: g.whitePlayerId, black: g.blackPlayerId, result: g.result }));
        const arm = gs.find((g) => g.kind === 'armageddon');
        const state = matchupState(
          { playerA: p.whitePlayerId, playerB: p.blackPlayerId! },
          regular,
          arm ? { white: arm.whitePlayerId, black: arm.blackPlayerId, result: arm.result } : null,
          this.rng,
        );
        if (state.kind === 'decided') {
          await tx.update(pairings).set({ winnerId: state.winner, status: 'completed' }).where(eq(pairings.id, p.id));
          continue;
        }
        allDecided = false;
        if (state.kind === 'next_game') await this.createKnockoutGame(tx, t, current, p.id, state.gameNumber, state.white, state.black, 'knockout');
        else await this.createKnockoutGame(tx, t, current, p.id, 4, state.white, state.black, 'armageddon');
        this.again = true;
      }
      if (!allDecided) return;
      await tx.update(tournamentRounds).set({ completedAt: now }).where(eq(tournamentRounds.id, current.id));
      const winners = (await tx.select().from(pairings).where(eq(pairings.roundId, current.id)).orderBy(asc(pairings.boardNumber))).map((p) => p.winnerId!);
      if (winners.length === 1) {
        await this.finishTournament(tx, t, now, winners[0], `${SYSTEM}: champion decided`);
        return;
      }
      // Losers no longer need their remaining knockout sessions.
      const losers = (await tx.select().from(pairings).where(eq(pairings.roundId, current.id))).map((p) => (p.winnerId === p.whitePlayerId ? p.blackPlayerId! : p.whitePlayerId));
      const later = rounds.filter((r) => r.roundNumber > current.roundNumber).map((r) => r.id);
      if (losers.length && later.length) {
        const laterSessions = (await tx.select({ id: sessions.id }).from(sessions).where(inArray(sessions.roundId, later))).map((s) => s.id);
        if (laterSessions.length) {
          await tx.update(reservations).set({ status: 'released' })
            .where(and(inArray(reservations.playerId, losers), inArray(reservations.sessionId, laterSessions)));
        }
      }
      const next = rounds.find((r) => r.roundNumber === current.roundNumber + 1)!;
      await this.createMatchups(tx, t, next, nextRoundMatchups(winners));
      this.again = true;
    });
  }

  // ---------- games ----------

  /**
   * Start every scheduled game whose time has come, but only in a running
   * tournament, and never while either player is still in another
   * tournament game (if another event's game overran, this one waits).
   */
  private async startDueGames(now: Date) {
    const due = await this.db.select({ id: games.id, white: games.whitePlayerId, black: games.blackPlayerId }).from(games)
      .innerJoin(pairings, eq(pairings.id, games.pairingId))
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .innerJoin(tournaments, eq(tournaments.id, tournamentRounds.tournamentId))
      .where(and(
        eq(games.status, 'scheduled'), lte(games.scheduledStart, now), inArray(tournaments.status, ['league', 'knockout']),
        ...(this.only ? [inArray(tournaments.id, [...this.only(), '00000000-0000-0000-0000-000000000000'])] : []),
      ))
      .orderBy(asc(games.scheduledStart));
    if (!due.length) return;
    const busy = new Set((await this.db.select({ white: games.whitePlayerId, black: games.blackPlayerId }).from(games)
      .where(and(eq(games.status, 'in_progress'), ne(games.kind, 'friendly')))).flatMap((g) => [g.white, g.black]));
    for (const g of due) {
      if (busy.has(g.white) || busy.has(g.black)) continue;
      busy.add(g.white);
      busy.add(g.black);
      try {
        await this.hub.start(g.id);
      } catch (e) {
        if ((e as { code?: string }).code !== 'invalid_status') console.error(`runner: could not start game ${g.id}`, e);
      }
    }
  }

  /** Live games of a cancelled tournament stop at once, with no result. */
  private async abortCancelledGames() {
    const live = await this.db.select({ id: games.id }).from(games)
      .innerJoin(pairings, eq(pairings.id, games.pairingId))
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .innerJoin(tournaments, eq(tournaments.id, tournamentRounds.tournamentId))
      .where(and(
        eq(games.status, 'in_progress'), eq(tournaments.status, 'cancelled'),
        ...(this.only ? [inArray(tournaments.id, [...this.only(), '00000000-0000-0000-0000-000000000000'])] : []),
      ));
    for (const g of live) await this.hub.abort(g.id).catch(() => undefined);
  }

  // ---------- endings ----------

  private async endEarly(t: T, now: Date) {
    await this.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(tournaments).where(eq(tournaments.id, t.id)).for('update');
      if (locked.status !== 'league') return;
      const table = await this.recomputeStandings(tx, t.id);
      await tx.update(tournamentRounds).set({ completedAt: now })
        .where(and(eq(tournamentRounds.tournamentId, t.id), sql`${tournamentRounds.completedAt} is null`));
      await this.finishTournament(tx, t, now, table[0]?.id ?? null, `${SYSTEM}: fewer than two players left to pair`);
    });
  }

  private async finishTournament(tx: Tx, t: T, now: Date, champion: string | null, reason: string) {
    await tx.update(tournaments).set({ status: 'completed', updatedAt: now }).where(eq(tournaments.id, t.id));
    await tx.update(reservations).set({ status: 'released' }).where(and(eq(reservations.tournamentId, t.id), ne(reservations.status, 'released')));
    await audit(tx, t.createdBy, 'tournament.complete', reason, { tournamentId: t.id, champion });
  }

  // ---------- helpers ----------

  /**
   * When a new round starts: `gap` after now (the previous round just
   * ended). If the planned session is later than that, the session and
   * everything after it move up, so the published schedule stays true.
   */
  private async roundStart(tx: Tx, t: T, planned: Date, gap: number) {
    const start = new Date(this.now() + gap);
    await pullForward(tx, t.id, planned, start);
    return start;
  }

  /** The slot's start, or `lead` from now if the slot has already begun. */
  private startTime(slot: Date, lead: number) {
    const now = this.now();
    return slot.getTime() > now ? slot : new Date(now + lead);
  }

  private rounds(tournamentId: string, tx: Tx | Db = this.db) {
    return tx.select().from(tournamentRounds).where(eq(tournamentRounds.tournamentId, tournamentId)).orderBy(asc(tournamentRounds.type), asc(tournamentRounds.roundNumber));
  }

  private async roundFinished(roundId: string) {
    const [{ open }] = await this.db.select({ open: sql<number>`count(*)::int` }).from(games)
      .innerJoin(pairings, eq(pairings.id, games.pairingId))
      .where(and(eq(pairings.roundId, roundId), inArray(games.status, ['scheduled', 'in_progress'])));
    return open === 0;
  }

  private async participantCount(tournamentId: string) {
    const [{ n }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(registrations)
      .where(and(eq(registrations.tournamentId, tournamentId), eq(registrations.status, 'registered')));
    return n;
  }

  private async players(tx: Tx | Db, tournamentId: string) {
    const rows = await tx.select({ id: users.id })
      .from(registrations)
      .innerJoin(users, eq(users.id, registrations.playerId))
      .where(and(eq(registrations.tournamentId, tournamentId), eq(registrations.status, 'registered')))
      .orderBy(asc(registrations.registeredAt), asc(users.id));
    return rows.map((r, i) => ({ id: r.id, seed: i + 1 }));
  }
}
