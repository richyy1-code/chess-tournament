import { and, asc, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { schema, type Db } from '@ct/database';
import { DomainError } from '../../lib/errors.ts';
import type { GameKind, TimeControl } from '@ct/shared-types';

const { games, moves, users, pairings, tournamentRounds, tournaments } = schema;
export type GameRow = typeof games.$inferSelect;
export type MoveRow = typeof moves.$inferSelect;

const w = alias(users, 'w');
const b = alias(users, 'b');

export async function loadGame(db: Db, id: string) {
  const [row] = await db
    .select({ game: games, whiteName: w.username, blackName: b.username })
    .from(games)
    .innerJoin(w, eq(w.id, games.whitePlayerId))
    .innerJoin(b, eq(b.id, games.blackPlayerId))
    .where(eq(games.id, id));
  if (!row) return null;
  const ms = await db.select().from(moves).where(eq(moves.gameId, id)).orderBy(asc(moves.ply));
  return { ...row, moves: ms };
}

export async function inProgressGameIds(db: Db): Promise<string[]> {
  const rows = await db.select({ id: games.id }).from(games).where(eq(games.status, 'in_progress'));
  return rows.map((r) => r.id);
}

export async function createGame(
  db: Db,
  g: { whitePlayerId: string; blackPlayerId: string; kind: GameKind; timeControl: TimeControl; pairingId?: string; gameNumber?: number; scheduledStart?: Date },
) {
  const [row] = await db.insert(games).values({
    whitePlayerId: g.whitePlayerId,
    blackPlayerId: g.blackPlayerId,
    kind: g.kind,
    timeControl: g.timeControl,
    pairingId: g.pairingId,
    gameNumber: g.gameNumber ?? 1,
    scheduledStart: g.scheduledStart,
    whiteMs: g.timeControl.white * 1000,
    blackMs: g.timeControl.black * 1000,
  }).returning();
  return row;
}

export async function usersByName(db: Db, names: string[]) {
  return db.select({ id: users.id, username: users.username }).from(users).where(inArray(users.username, names));
}

export async function gamesForPlayer(db: Db, userId: string) {
  return db
    .select({ id: games.id, status: games.status, result: games.result, kind: games.kind, white: w.username, black: b.username, startedAt: games.startedAt, scheduledStart: games.scheduledStart })
    .from(games)
    .innerJoin(w, eq(w.id, games.whitePlayerId))
    .innerJoin(b, eq(b.id, games.blackPlayerId))
    .where(or(eq(games.whitePlayerId, userId), eq(games.blackPlayerId, userId)))
    .orderBy(desc(games.startedAt))
    .limit(50);
}

/** Tournament games being played right now, newest first (for spectators). */
export async function liveGames(db: Db, limit = 50) {
  return db
    .select({
      id: games.id, kind: games.kind, gameNumber: games.gameNumber, startedAt: games.startedAt,
      white: w.username, black: b.username,
      tournamentId: tournaments.id, tournamentName: tournaments.name, roundType: tournamentRounds.type, roundNumber: tournamentRounds.roundNumber,
    })
    .from(games)
    .innerJoin(w, eq(w.id, games.whitePlayerId))
    .innerJoin(b, eq(b.id, games.blackPlayerId))
    .innerJoin(pairings, eq(pairings.id, games.pairingId))
    .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
    .innerJoin(tournaments, eq(tournaments.id, tournamentRounds.tournamentId))
    .where(and(eq(games.status, 'in_progress'), ne(games.kind, 'friendly')))
    .orderBy(desc(games.startedAt))
    .limit(limit);
}

/** Aborted games in tournaments that are still running: they need an admin's result. */
export async function abortedTournamentGames(db: Db) {
  return db
    .select({
      id: games.id, kind: games.kind, gameNumber: games.gameNumber, endedAt: games.endedAt,
      white: w.username, black: b.username,
      tournamentId: tournaments.id, tournamentName: tournaments.name, roundType: tournamentRounds.type, roundNumber: tournamentRounds.roundNumber,
    })
    .from(games)
    .innerJoin(w, eq(w.id, games.whitePlayerId))
    .innerJoin(b, eq(b.id, games.blackPlayerId))
    .innerJoin(pairings, eq(pairings.id, games.pairingId))
    .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
    .innerJoin(tournaments, eq(tournaments.id, tournamentRounds.tournamentId))
    // League no-shows are settled automatically as a loss for both; knockout ones need an admin.
    .where(and(
      eq(games.status, 'aborted'), inArray(tournaments.status, ['league', 'knockout']),
      sql`not (${games.kind} = 'league' and coalesce(${games.termination}::text, '') = 'abandoned')`,
    ))
    .orderBy(asc(games.endedAt));
}

/** Give an aborted tournament game a result. Only aborted games in running tournaments qualify. */
export async function settleAbortedGame(db: Db, id: string, result: '1-0' | '0-1' | '1/2-1/2') {
  const open = (await abortedTournamentGames(db)).some((g) => g.id === id);
  if (!open) throw new DomainError(409, 'not_unsettled', 'Only an aborted game in a running tournament can be settled');
  const [row] = await db.update(games).set({ status: 'completed', result, termination: 'admin_decision' })
    .where(and(eq(games.id, id), eq(games.status, 'aborted'))).returning();
  if (!row) throw new DomainError(409, 'not_unsettled', 'That game was already settled');
  return row;
}
