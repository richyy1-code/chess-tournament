import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { schema, type Db } from '@ct/database';
import type { HeadToHead, PlayerStats, WDL } from '@ct/shared-types';
import { DomainError } from '../../lib/errors.ts';

const { users, playerProfiles, games, pairings, tournamentRounds, tournaments, registrations, standings } = schema;
const w = alias(users, 'w');
const b = alias(users, 'b');

const empty = (): WDL => ({ wins: 0, draws: 0, losses: 0 });

/** Public profile and record for a player. Counts finished, decided games only. */
export async function playerStats(db: Db, username: string): Promise<PlayerStats> {
  const [u] = await db.select({ id: users.id, username: users.username, createdAt: users.createdAt, bio: playerProfiles.bio })
    .from(users).leftJoin(playerProfiles, eq(playerProfiles.userId, users.id))
    .where(eq(users.username, username.toLowerCase()));
  if (!u) throw new DomainError(404, 'not_found', 'Player not found');

  const rows = await db.select({
    id: games.id, kind: games.kind, result: games.result, termination: games.termination, endedAt: games.endedAt,
    whiteId: games.whitePlayerId, blackId: games.blackPlayerId, white: w.username, black: b.username,
    tournamentId: tournaments.id, tournamentName: tournaments.name,
  }).from(games)
    .innerJoin(w, eq(w.id, games.whitePlayerId))
    .innerJoin(b, eq(b.id, games.blackPlayerId))
    .leftJoin(pairings, eq(pairings.id, games.pairingId))
    .leftJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
    .leftJoin(tournaments, eq(tournaments.id, tournamentRounds.tournamentId))
    .where(and(eq(games.status, 'completed'), or(eq(games.whitePlayerId, u.id), eq(games.blackPlayerId, u.id))))
    .orderBy(desc(games.endedAt));

  const total = empty();
  const asWhite = empty();
  const asBlack = empty();
  let streak = 0;
  let streakOpen = true;
  for (const g of rows) {
    const side = g.whiteId === u.id ? 'white' : 'black';
    const bucket = side === 'white' ? asWhite : asBlack;
    const outcome = g.result === '1/2-1/2' ? 'draws' : (g.result === '1-0') === (side === 'white') ? 'wins' : 'losses';
    if (g.result === '*') continue;
    total[outcome]++;
    bucket[outcome]++;
    // Current winning streak, newest first.
    if (streakOpen) {
      if (outcome === 'wins') streak++;
      else streakOpen = false;
    }
  }

  const regs = await db.select({
    id: tournaments.id, name: tournaments.name, status: tournaments.status, startsAt: tournaments.startsAt,
    registration: registrations.status,
  }).from(registrations)
    .innerJoin(tournaments, eq(tournaments.id, registrations.tournamentId))
    .where(eq(registrations.playerId, u.id))
    .orderBy(desc(tournaments.startsAt))
    .limit(20);
  const ids = regs.map((r) => r.id);
  const ranks = ids.length
    ? await db.select({ tournamentId: standings.tournamentId, rank: standings.rank, points: standings.points, qualified: standings.qualified })
      .from(standings).where(and(eq(standings.playerId, u.id), inArray(standings.tournamentId, ids)))
    : [];
  // Knockout: champion if they won the last knockout pairing of a completed tournament.
  const champions = ids.length
    ? await db.select({ tournamentId: tournamentRounds.tournamentId, round: tournamentRounds.roundNumber, winnerId: pairings.winnerId })
      .from(pairings).innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .where(and(inArray(tournamentRounds.tournamentId, ids), eq(tournamentRounds.type, 'knockout')))
    : [];
  const champion = (tid: string) => {
    const ko = champions.filter((c) => c.tournamentId === tid);
    if (!ko.length) return false;
    const last = Math.max(...ko.map((c) => c.round));
    const finals = ko.filter((c) => c.round === last);
    return finals.length === 1 && finals[0].winnerId === u.id;
  };

  const played = total.wins + total.draws + total.losses;
  return {
    username: u.username,
    bio: u.bio ?? null,
    joinedAt: u.createdAt.toISOString(),
    games: played,
    score: played ? Math.round(((total.wins + total.draws / 2) / played) * 1000) / 10 : 0,
    total, asWhite, asBlack,
    winStreak: streak,
    tournaments: regs.map((r) => {
      const s = ranks.find((x) => x.tournamentId === r.id);
      return {
        id: r.id, name: r.name, status: r.status, startsAt: r.startsAt.toISOString(),
        disqualified: r.registration === 'disqualified',
        leagueRank: s?.rank ?? null, points: s?.points ?? null, qualified: s?.qualified ?? false,
        champion: r.status === 'completed' && champion(r.id),
      };
    }),
    recent: rows.slice(0, 20).map((g) => ({
      id: g.id, kind: g.kind, result: g.result, termination: g.termination, endedAt: g.endedAt?.toISOString() ?? null,
      color: g.whiteId === u.id ? 'white' : 'black',
      opponent: g.whiteId === u.id ? g.black : g.white,
      tournamentId: g.tournamentId, tournamentName: g.tournamentName,
    })),
  };
}

/** The signed-in player's finished games against another player, and the score between them. */
export async function headToHead(db: Db, meId: string, username: string): Promise<HeadToHead> {
  const [them] = await db.select({ id: users.id }).from(users).where(eq(users.username, username.toLowerCase()));
  if (!them) throw new DomainError(404, 'not_found', 'Player not found');
  const rows = await db.select({
    id: games.id, kind: games.kind, result: games.result, termination: games.termination, endedAt: games.endedAt,
    whiteId: games.whitePlayerId, white: w.username, black: b.username,
    tournamentId: tournaments.id, tournamentName: tournaments.name,
  }).from(games)
    .innerJoin(w, eq(w.id, games.whitePlayerId))
    .innerJoin(b, eq(b.id, games.blackPlayerId))
    .leftJoin(pairings, eq(pairings.id, games.pairingId))
    .leftJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
    .leftJoin(tournaments, eq(tournaments.id, tournamentRounds.tournamentId))
    .where(and(eq(games.status, 'completed'), or(
      and(eq(games.whitePlayerId, meId), eq(games.blackPlayerId, them.id)),
      and(eq(games.whitePlayerId, them.id), eq(games.blackPlayerId, meId)),
    )))
    .orderBy(desc(games.endedAt));
  const total = empty();
  for (const g of rows) {
    if (g.result === '*') continue;
    const mine = g.whiteId === meId ? 'white' : 'black';
    total[g.result === '1/2-1/2' ? 'draws' : (g.result === '1-0') === (mine === 'white') ? 'wins' : 'losses']++;
  }
  return {
    total,
    games: rows.slice(0, 50).map((g) => ({
      id: g.id, kind: g.kind, result: g.result, termination: g.termination, endedAt: g.endedAt?.toISOString() ?? null,
      color: g.whiteId === meId ? 'white' : 'black',
      opponent: g.whiteId === meId ? g.black : g.white,
      tournamentId: g.tournamentId, tournamentName: g.tournamentName,
    })),
  };
}
