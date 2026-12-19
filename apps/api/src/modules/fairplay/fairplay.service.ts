import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { schema, type Db } from '@ct/database';
import { DomainError } from '../../lib/errors.ts';
import { audit } from '../audit/audit.ts';
import type { GameHub } from '../games/hub.ts';

const { fairPlayReports: reports, appeals, games, pairings, tournamentRounds, tournaments, registrations, standings, users } = schema;
const white = alias(users, 'white');
const black = alias(users, 'black');

const reportColumns = {
  id: reports.id,
  gameId: reports.gameId,
  playerId: reports.playerId,
  username: users.username,
  riskLevel: reports.riskLevel,
  status: reports.status,
  evidence: reports.evidence,
  decisionReason: reports.decisionReason,
  reviewedAt: reports.reviewedAt,
  createdAt: reports.createdAt,
  tournamentId: tournaments.id,
  tournamentName: tournaments.name,
  roundType: tournamentRounds.type,
  roundNumber: tournamentRounds.roundNumber,
};

function baseQuery(db: Db) {
  return db.select(reportColumns).from(reports)
    .innerJoin(users, eq(users.id, reports.playerId))
    .innerJoin(games, eq(games.id, reports.gameId))
    .innerJoin(pairings, eq(pairings.id, games.pairingId))
    .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
    .innerJoin(tournaments, eq(tournaments.id, tournamentRounds.tournamentId));
}

export async function listReports(db: Db) {
  const rows = await baseQuery(db).orderBy(desc(reports.createdAt));
  const order = { open: 0, reviewing: 1, upheld: 2, dismissed: 3 } as const;
  return rows.sort((a, b) => order[a.status] - order[b.status]);
}

export async function getReport(db: Db, id: string) {
  const [r] = await baseQuery(db).where(eq(reports.id, id));
  if (!r) throw new DomainError(404, 'not_found', 'Report not found');
  const [game] = await db.select({
    id: games.id, pgn: games.pgn, result: games.result, termination: games.termination, kind: games.kind,
    white: white.username, black: black.username,
  }).from(games)
    .innerJoin(white, eq(white.id, games.whitePlayerId))
    .innerJoin(black, eq(black.id, games.blackPlayerId))
    .where(eq(games.id, r.gameId));
  const list = await db.select().from(appeals).where(eq(appeals.reportId, id)).orderBy(desc(appeals.createdAt));
  return { ...r, game, appeals: list };
}

async function lockOpen(tx: Parameters<Parameters<Db['transaction']>[0]>[0], id: string) {
  const [r] = await tx.select().from(reports).where(eq(reports.id, id)).for('update');
  if (!r) throw new DomainError(404, 'not_found', 'Report not found');
  if (r.status !== 'open' && r.status !== 'reviewing') throw new DomainError(409, 'already_decided', 'This report has already been decided');
  return r;
}

export async function dismissReport(db: Db, adminId: string, id: string, reason: string) {
  return db.transaction(async (tx) => {
    const r = await lockOpen(tx, id);
    const [row] = await tx.update(reports).set({ status: 'dismissed', reviewedBy: adminId, reviewedAt: new Date(), decisionReason: reason })
      .where(eq(reports.id, id)).returning();
    await audit(tx, adminId, 'fairplay.dismiss', reason, { reportId: id, playerId: r.playerId, gameId: r.gameId });
    return row;
  });
}

/**
 * Uphold a report: the player is disqualified from that tournament. Their
 * unfinished games are forfeited, and any knockout match they're still in
 * goes to the opponent. Finished results stand.
 */
export async function upholdReport(db: Db, hub: GameHub | undefined, adminId: string, id: string, reason: string, onChange?: () => void) {
  const { playerId, tournamentId, live } = await db.transaction(async (tx) => {
    const r = await lockOpen(tx, id);
    const [{ tournamentId }] = await tx.select({ tournamentId: tournamentRounds.tournamentId }).from(games)
      .innerJoin(pairings, eq(pairings.id, games.pairingId))
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .where(eq(games.id, r.gameId));
    await tx.update(reports).set({ status: 'upheld', reviewedBy: adminId, reviewedAt: new Date(), decisionReason: reason }).where(eq(reports.id, id));
    await tx.update(registrations).set({ status: 'disqualified' })
      .where(and(eq(registrations.tournamentId, tournamentId), eq(registrations.playerId, r.playerId)));
    await tx.delete(standings).where(and(eq(standings.tournamentId, tournamentId), eq(standings.playerId, r.playerId)));

    // The player's unfinished games in this tournament.
    const mine = await tx.select({ game: games, pairing: pairings, roundType: tournamentRounds.type }).from(games)
      .innerJoin(pairings, eq(pairings.id, games.pairingId))
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .where(and(
        eq(tournamentRounds.tournamentId, tournamentId),
        inArray(games.status, ['scheduled', 'in_progress']),
        or(eq(games.whitePlayerId, r.playerId), eq(games.blackPlayerId, r.playerId)),
      ));
    const live: string[] = [];
    for (const { game } of mine) {
      if (game.status === 'in_progress') {
        live.push(game.id);
        continue;
      }
      await tx.update(games).set({
        status: 'completed', result: game.whitePlayerId === r.playerId ? '0-1' : '1-0', termination: 'admin_decision', endedAt: new Date(),
      }).where(eq(games.id, game.id));
    }
    // Knockout matches still undecided go to the opponent.
    const open = await tx.select({ p: pairings }).from(pairings)
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .where(and(
        eq(tournamentRounds.tournamentId, tournamentId),
        eq(tournamentRounds.type, 'knockout'),
        or(eq(pairings.whitePlayerId, r.playerId), eq(pairings.blackPlayerId, r.playerId)),
      ));
    for (const { p } of open) {
      if (p.winnerId) continue;
      const opponent = p.whitePlayerId === r.playerId ? p.blackPlayerId : p.whitePlayerId;
      await tx.update(pairings).set({ winnerId: opponent, status: 'completed' }).where(eq(pairings.id, p.id));
    }
    await audit(tx, adminId, 'fairplay.uphold', reason, { reportId: id, playerId: r.playerId, gameId: r.gameId, tournamentId, disqualified: true });
    return { playerId: r.playerId, tournamentId, live };
  });
  for (const gameId of live) await hub?.forfeit(gameId, playerId).catch(() => undefined);
  onChange?.();
  return { id, status: 'upheld' as const, playerId, tournamentId };
}

// ---------- appeals ----------

export async function myReports(db: Db, playerId: string) {
  const rows = await baseQuery(db).where(and(eq(reports.playerId, playerId), inArray(reports.status, ['upheld', 'dismissed'])))
    .orderBy(desc(reports.createdAt));
  // Players see decisions that affected them, never open investigations or engine details.
  const visible = rows.filter((r) => r.status === 'upheld' || r.reviewedAt);
  const ids = visible.map((r) => r.id);
  const list = ids.length ? await db.select().from(appeals).where(inArray(appeals.reportId, ids)) : [];
  return visible
    .filter((r) => r.status === 'upheld' || list.some((a) => a.reportId === r.id))
    .map(({ evidence: _e, riskLevel: _r, ...r }) => ({ ...r, appeal: list.find((a) => a.reportId === r.id) ?? null }));
}

export async function createAppeal(db: Db, playerId: string, reportId: string, statement: string) {
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(reports).where(eq(reports.id, reportId)).for('update');
    if (!r || r.playerId !== playerId) throw new DomainError(404, 'not_found', 'Report not found');
    if (r.status !== 'upheld') throw new DomainError(409, 'not_appealable', 'Only upheld decisions can be appealed');
    const [existing] = await tx.select({ id: appeals.id }).from(appeals).where(eq(appeals.reportId, reportId));
    if (existing) throw new DomainError(409, 'already_appealed', 'You have already appealed this decision');
    const [row] = await tx.insert(appeals).values({ reportId, playerId, statement }).returning();
    return row;
  });
}

export async function listAppeals(db: Db) {
  return db.select({
    id: appeals.id, reportId: appeals.reportId, statement: appeals.statement, decision: appeals.decision,
    decidedAt: appeals.decidedAt, createdAt: appeals.createdAt, username: users.username,
  }).from(appeals).innerJoin(users, eq(users.id, appeals.playerId)).orderBy(desc(appeals.createdAt));
}

/**
 * Decide an appeal. Granting clears the player's record (the report becomes
 * dismissed). Results already applied in that tournament stand.
 */
export async function decideAppeal(db: Db, adminId: string, appealId: string, grant: boolean, reason: string) {
  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(appeals).where(eq(appeals.id, appealId)).for('update');
    if (!a) throw new DomainError(404, 'not_found', 'Appeal not found');
    if (a.decision) throw new DomainError(409, 'already_decided', 'This appeal has already been decided');
    const [row] = await tx.update(appeals).set({ decision: `${grant ? 'granted' : 'denied'}: ${reason}`, decidedBy: adminId, decidedAt: new Date() })
      .where(eq(appeals.id, appealId)).returning();
    if (grant) await tx.update(reports).set({ status: 'dismissed', decisionReason: `Appeal granted: ${reason}` }).where(eq(reports.id, a.reportId));
    await audit(tx, adminId, grant ? 'fairplay.appeal_grant' : 'fairplay.appeal_deny', reason, { appealId, reportId: a.reportId, playerId: a.playerId });
    return row;
  });
}
