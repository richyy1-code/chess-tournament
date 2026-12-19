import { describe, it, expect, afterAll } from 'vitest';
import { createDb, pingDb, schema } from '@ct/database';

// Runs against a real, migrated database when DATABASE_URL is set (CI does this).
const url = process.env.DATABASE_URL;
const { db, pool } = url ? createDb(url) : ({} as ReturnType<typeof createDb>);

describe.skipIf(!url)('database (integration)', () => {
  afterAll(() => pool.end());

  it('connects and has the migrated tables', async () => {
    expect(await pingDb(db)).toBe(true);
    const rows = await db.select().from(schema.tournaments).limit(1);
    expect(Array.isArray(rows)).toBe(true);
  });

  it('rejects a duplicate move for the same ply', async () => {
    await db.transaction(async (tx) => {
      const [u1] = await tx.insert(schema.users).values({ email: 'w@test.local', username: 'w_test' }).returning();
      const [u2] = await tx.insert(schema.users).values({ email: 'b@test.local', username: 'b_test' }).returning();
      const [t] = await tx.insert(schema.tournaments).values({
        name: 'T', maxParticipants: 4, createdBy: u1.id,
        registrationClosesAt: new Date(), startsAt: new Date(Date.now() + 3600e3),
        settings: { timeControl: { white: 900, black: 900, increment: 0 }, sessionMinutes: 30, bufferMinutes: 10, tiebreakReserveMinutes: 15, breakBeforeKnockoutMinutes: 10 },
      }).returning();
      const [r] = await tx.insert(schema.tournamentRounds).values({ tournamentId: t.id, type: 'league', roundNumber: 1 }).returning();
      const [p] = await tx.insert(schema.pairings).values({ roundId: r.id, boardNumber: 1, whitePlayerId: u1.id, blackPlayerId: u2.id }).returning();
      const [g] = await tx.insert(schema.games).values({
        pairingId: p.id, kind: 'league', timeControl: { white: 900, black: 900, increment: 0 },
        whitePlayerId: u1.id, blackPlayerId: u2.id, whiteMs: 900000, blackMs: 900000,
      }).returning();
      const move = { gameId: g.id, ply: 1, uci: 'e2e4', san: 'e4', fenAfter: 'x', whiteMs: 899000, blackMs: 900000 };
      await tx.insert(schema.moves).values(move);
      await expect(tx.insert(schema.moves).values(move)).rejects.toThrow();
      tx.rollback();
    }).catch((e: Error) => {
      if (!/rollback/i.test(e.message)) throw e;
    });
  });
});
