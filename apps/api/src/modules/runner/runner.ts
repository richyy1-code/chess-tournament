import { and, asc, eq, inArray, lte, ne, sql } from 'drizzle-orm';
import { schema, type Db } from '@ct/database';
import { RULES, type GameResult } from '@ct/shared-types';
import {
  canStart, computeStandings, firstRoundMatchups, matchupState, nextRoundMatchups, pairSwissRound, qualifierCount,
  type LeagueGame, type MatchGame,
} from '@ct/tournament-engine';
import { audit } from '../audit/audit.ts';
import { cancelTournament, closeRegistration } from '../tournaments/tournaments.service.ts';
import type { GameHub } from '../games/hub.ts';

const { tournaments, tournamentRounds, sessions, registrations, pairings, games, standings, reservations, users } = schema;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type T = typeof tournaments.$inferSelect;
type Round = typeof tournamentRounds.$inferSelect;

const SYSTEM = 'Automatic (tournament runner)';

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
      for (const p of pairs) {
        const [row] = await tx.insert(pairings).values({
          roundId: r.id, boardNumber: p.board, whitePlayerId: p.white, blackPlayerId: p.black,
          status: p.black ? 'scheduled' : 'bye', winnerId: p.black ? null : p.white,
        }).returning();
        if (p.black) {
          await tx.insert(games).values({
            pairingId: row.id, sessionId: session.id, gameNumber: 1, kind: 'league', timeControl: t.settings.timeControl,
            whitePlayerId: p.white, blackPlayerId: p.black, whiteMs: t.settings.timeControl.white * 1000, blackMs: t.settings.timeControl.black * 1000,
            scheduledStart: session.startsAt,
          });
        }
      }
      await tx.update(tournamentRounds).set({ pairingsPublishedAt: new Date(this.now()) }).where(eq(tournamentRounds.id, r.id));
    });
  }

  private async leagueHistory(tx: Tx | Db, tournamentId: string): Promise<LeagueGame[]> {
    const rows = await tx
      .select({ round: tournamentRounds.roundNumber, white: pairings.whitePlayerId, black: pairings.blackPlayerId, result: games.result, status: games.status })
      .from(pairings)
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .leftJoin(games, eq(games.pairingId, pairings.id))
      .where(and(eq(tournamentRounds.tournamentId, tournamentId), eq(tournamentRounds.type, 'league')));
    // Aborted games (both players vanished) count as unplayed until an admin sets a result.
    return rows.map((r) => ({ round: r.round, white: r.white, black: r.black, result: (r.status === 'completed' ? r.result : '*') as GameResult }));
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
      const q = qualifierCount(table.length);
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
      await this.createMatchups(tx, t, ko1, firstRoundMatchups(qualifiers));
    });
  }

  private async createMatchups(tx: Tx, t: T, round: Round, list: { slot: number; playerA: string; playerB: string }[]) {
    for (const m of list) {
      const [p] = await tx.insert(pairings).values({ roundId: round.id, boardNumber: m.slot, whitePlayerId: m.playerA, blackPlayerId: m.playerB }).returning();
      await this.createKnockoutGame(tx, t, round, p.id, 1, m.playerA, m.playerB, 'knockout');
    }
    await tx.update(tournamentRounds).set({ pairingsPublishedAt: new Date(this.now()) }).where(eq(tournamentRounds.id, round.id));
  }

  private async createKnockoutGame(tx: Tx, t: T, round: Round, pairingId: string, gameNumber: number, white: string, black: string, kind: 'knockout' | 'armageddon') {
    const slot = kind === 'armageddon' ? 4 : gameNumber;
    const [session] = await tx.select().from(sessions).where(and(eq(sessions.roundId, round.id), eq(sessions.slot, slot)));
    const tc = kind === 'armageddon' ? (t.settings.armageddon ?? RULES.armageddon) : t.settings.timeControl;
    // If an earlier game ran late, the next one starts as soon as possible instead.
    const start = new Date(Math.max(session.startsAt.getTime(), this.now()));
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
        await tx.update(tournaments).set({ status: 'completed', updatedAt: now }).where(eq(tournaments.id, t.id));
        await tx.update(reservations).set({ status: 'released' }).where(and(eq(reservations.tournamentId, t.id), ne(reservations.status, 'released')));
        await audit(tx, t.createdBy, 'tournament.complete', `${SYSTEM}: champion decided`, { tournamentId: t.id, champion: winners[0] });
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

  /** Start every scheduled tournament game whose time has come. */
  private async startDueGames(now: Date) {
    const due = await this.db.select({ id: games.id }).from(games)
      .where(and(eq(games.status, 'scheduled'), lte(games.scheduledStart, now), ne(games.kind, 'friendly')));
    for (const g of due) {
      try {
        await this.hub.start(g.id);
      } catch (e) {
        if ((e as { code?: string }).code !== 'invalid_status') console.error(`runner: could not start game ${g.id}`, e);
      }
    }
  }

  // ---------- helpers ----------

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
