import { describe, it, expect, afterAll } from 'vitest';
import { and, asc, eq } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';
import { GameHub } from './modules/games/hub.ts';
import { TournamentRunner } from './modules/runner/runner.ts';
import { createTournament, getTournament, openRegistration, register } from './modules/tournaments/tournaments.service.ts';
import { ensureUser } from './modules/users/users.service.ts';

const url = process.env.DATABASE_URL;
const { db, pool } = url ? createDb(url) : ({} as ReturnType<typeof createDb>);
const run = Math.random().toString(36).slice(2, 8);
const MIN = 60_000;

describe.skipIf(!url)('tournament runner (integration): a full tournament with no manual steps', () => {
  afterAll(() => pool.end());

  it('runs registration → Swiss league → knockout with Armageddon → champion', async () => {
    // A fake clock drives both the runner and the game server.
    const start = Date.UTC(2031, 5, 1, 10) + Math.floor(Math.random() * 1000) * 7 * 24 * 60 * MIN;
    let now = start - 3 * 60 * MIN;
    let seed = 7;
    const rng = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
    const hub = new GameHub(db, { publish: () => {} }, { now: () => now });
    const scope: string[] = [];
    const runner = new TournamentRunner(db, hub, { now: () => now, rng, only: () => scope });

    const admin = await ensureUser(db, `r_admin_${run}`, async () => ({ email: `r_admin_${run}@test.local`, username: `r_admin_${run}` }));
    const t = await createTournament(db, admin.id, {
      name: `Runner ${run}`, maxParticipants: 8,
      registrationClosesAt: new Date(start - 30 * MIN).toISOString(), startsAt: new Date(start).toISOString(),
    });
    scope.push(t.id);
    await openRegistration(db, admin.id, t.id, 'test');
    const players = [];
    for (let i = 0; i < 6; i++) {
      const u = await ensureUser(db, `r_p${i}_${run}`, async () => ({ email: `r_p${i}_${run}@test.local`, username: `r_p${i}_${run}` }));
      await register(db, u.id, t.id);
      players.push(u);
    }

    const tournament = async () => (await db.select().from(schema.tournaments).where(eq(schema.tournaments.id, t.id)))[0];
    const tGames = () =>
      db.select({ game: schema.games, round: schema.tournamentRounds })
        .from(schema.games)
        .innerJoin(schema.pairings, eq(schema.pairings.id, schema.games.pairingId))
        .innerJoin(schema.tournamentRounds, eq(schema.tournamentRounds.id, schema.pairings.roundId))
        .where(eq(schema.tournamentRounds.tournamentId, t.id))
        .orderBy(asc(schema.games.scheduledStart));

    // Before the deadline nothing happens.
    await runner.tick();
    expect((await tournament()).status).toBe('registration_open');

    // At the deadline: registration closes, the league begins and round 1 is published.
    now = start - 30 * MIN;
    await runner.tick();
    expect((await tournament()).status).toBe('league');
    let gs = await tGames();
    expect(gs).toHaveLength(3); // 6 players, 3 boards
    expect(gs.every((g) => g.game.status === 'scheduled')).toBe(true);

    const REPETITION = ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8'];
    let firstMatchupId: string | null = null;
    const seenStarts: { scheduled: number; started: number }[] = [];

    for (let step = 0; step < 60 && (await tournament()).status !== 'completed'; step++) {
      gs = await tGames();
      const scheduled = gs.filter((g) => g.game.status === 'scheduled');
      if (scheduled.length) {
        now = Math.max(now, Math.min(...scheduled.map((g) => g.game.scheduledStart!.getTime())));
        await runner.tick();
      }
      const live = (await tGames()).filter((g) => g.game.status === 'in_progress');
      // Games in one session start together; resolve them a minute in, well inside every clock.
      if (live.length) now += MIN;
      for (const { game, round } of live) {
        seenStarts.push({ scheduled: game.scheduledStart!.getTime(), started: game.startedAt!.getTime() });
        if (round.type === 'knockout' && round.roundNumber === 1) {
          firstMatchupId ??= game.pairingId;
          if (game.pairingId === firstMatchupId) {
            // Draw every game of this matchup, Armageddon included, by repetition.
            for (const [ply, uci] of REPETITION.entries()) await hub.move(game.id, ply % 2 ? game.blackPlayerId : game.whitePlayerId, ply, uci);
            continue;
          }
        }
        await hub.resign(game.id, rng() < 0.5 ? game.whitePlayerId : game.blackPlayerId);
      }
      await runner.tick();
    }

    const final = await tournament();
    expect(final.status).toBe('completed');

    // Every game started exactly at its scheduled time.
    expect(seenStarts.length).toBeGreaterThan(0);
    expect(seenStarts.every((s) => s.started === s.scheduled)).toBe(true);

    // League: 2 rounds for 6 players, nobody met twice.
    const all = await tGames();
    const league = all.filter((g) => g.round.type === 'league');
    expect(league).toHaveLength(6);
    const pairsSeen = new Set(league.map((g) => [g.game.whitePlayerId, g.game.blackPlayerId].sort().join()));
    expect(pairsSeen.size).toBe(6);

    // Standings and four qualifiers (6 players → Q = 4).
    const table = await db.select().from(schema.standings).where(eq(schema.standings.tournamentId, t.id));
    expect(table).toHaveLength(6);
    expect(table.filter((s) => s.qualified)).toHaveLength(4);
    expect(table.reduce((n, s) => n + s.points, 0)).toBe(6); // 6 decisive league games

    // The drawn matchup went to Armageddon, and Black advanced on the draw.
    const arm = all.find((g) => g.game.kind === 'armageddon')!;
    expect(arm.game).toMatchObject({ result: '1/2-1/2', whiteMs: expect.any(Number) });
    expect(arm.game.timeControl).toEqual({ white: 300, black: 240, increment: 0 });
    const [armPairing] = await db.select().from(schema.pairings).where(eq(schema.pairings.id, arm.game.pairingId!));
    expect(armPairing.winnerId).toBe(arm.game.blackPlayerId);
    // Its three regular games used A-White, B-White, then a drawn colour.
    const trio = all.filter((g) => g.game.pairingId === arm.game.pairingId && g.game.kind === 'knockout').map((g) => g.game);
    expect(trio.map((g) => g.gameNumber)).toEqual([1, 2, 3]);
    expect(trio[0].whitePlayerId).toBe(armPairing.whitePlayerId);
    expect(trio[1].whitePlayerId).toBe(armPairing.blackPlayerId);

    // Two knockout rounds, one champion, and every reservation released.
    const koRounds = await db.select().from(schema.tournamentRounds)
      .where(and(eq(schema.tournamentRounds.tournamentId, t.id), eq(schema.tournamentRounds.type, 'knockout')));
    expect(koRounds.every((r) => r.completedAt)).toBe(true);
    const [champion] = await db.select().from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.action, 'tournament.complete')));
    expect(champion).toBeDefined();
    const held = await db.select().from(schema.reservations).where(eq(schema.reservations.tournamentId, t.id));
    expect(held.every((r) => r.status === 'released')).toBe(true);

    // The public detail view carries standings and every round for the page.
    const detail = await getTournament(db, t.id, { includeDrafts: false });
    expect(detail.standings.map((s) => s.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(detail.rounds.map((r) => `${r.type}${r.round}`)).toEqual(['league1', 'league2', 'knockout1', 'knockout2']);
    expect(detail.rounds.at(-1)!.pairings).toHaveLength(1);

    hub.close();
  }, 60_000);

  it('cancels a tournament that has fewer than four players at the start', async () => {
    const start = Date.UTC(2032, 0, 1, 10) + Math.floor(Math.random() * 1000) * 24 * 60 * MIN;
    let now = start - 60 * MIN;
    const hub = new GameHub(db, { publish: () => {} }, { now: () => now });
    const scope: string[] = [];
    const runner = new TournamentRunner(db, hub, { now: () => now, only: () => scope });
    const admin = await ensureUser(db, `r2_admin_${run}`, async () => ({ email: `r2_admin_${run}@test.local`, username: `r2_admin_${run}` }));
    const t = await createTournament(db, admin.id, {
      name: `Small ${run}`, maxParticipants: 8,
      registrationClosesAt: new Date(start - 30 * MIN).toISOString(), startsAt: new Date(start).toISOString(),
    });
    scope.push(t.id);
    await openRegistration(db, admin.id, t.id, 'test');
    for (let i = 0; i < 3; i++) {
      const u = await ensureUser(db, `r2_p${i}_${run}`, async () => ({ email: `r2_p${i}_${run}@test.local`, username: `r2_p${i}_${run}` }));
      await register(db, u.id, t.id);
    }
    now = start - 30 * MIN;
    await runner.tick();
    const status = async () => (await db.select().from(schema.tournaments).where(eq(schema.tournaments.id, t.id)))[0].status;
    expect(await status()).toBe('registration_closed');
    now = start;
    await runner.tick();
    expect(await status()).toBe('cancelled');
    hub.close();
  });
});
