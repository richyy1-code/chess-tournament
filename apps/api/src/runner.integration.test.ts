import { describe, it, expect, afterAll } from 'vitest';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';
import { GameHub } from './modules/games/hub.ts';
import { KNOCKOUT_BREAK_MS, TournamentRunner } from './modules/runner/runner.ts';
import { bringForward, relayoutOpenTournaments, cancelTournament, createTournament, getTournament, openRegistration, register } from './modules/tournaments/tournaments.service.ts';
import { abortedTournamentGames, settleAbortedGame } from './modules/games/games.repo.ts';
import { ensureUser } from './modules/users/users.service.ts';

const url = process.env.DATABASE_URL;
const { db, pool } = url ? createDb(url) : ({} as ReturnType<typeof createDb>);
const run = Math.random().toString(36).slice(2, 8);
const MIN = 60_000;
const ROUND_GAP = MIN;
const GAME_GAP = MIN;

type G = typeof schema.games.$inferSelect;
type R = typeof schema.tournamentRounds.$inferSelect;

/**
 * Timing guarantees for a finished tournament: nobody is ever in two games
 * at once, league rounds never overlap, and the knockout begins only after
 * the last league game, with the full break in between.
 */
function checkTimeline(all: { game: G; round: R }[]) {
  const played = all.filter((g) => g.game.startedAt && g.game.endedAt);
  const byPlayer = new Map<string, G[]>();
  for (const { game } of played) for (const p of [game.whitePlayerId, game.blackPlayerId]) byPlayer.set(p, [...(byPlayer.get(p) ?? []), game]);
  for (const list of byPlayer.values()) {
    list.sort((a, b) => a.startedAt!.getTime() - b.startedAt!.getTime());
    for (let i = 1; i < list.length; i++) expect(list[i].startedAt!.getTime()).toBeGreaterThanOrEqual(list[i - 1].endedAt!.getTime());
  }
  const league = played.filter((g) => g.round.type === 'league');
  const rounds = [...new Set(league.map((g) => g.round.roundNumber))].sort((a, b) => a - b);
  for (let i = 1; i < rounds.length; i++) {
    const prevEnd = Math.max(...league.filter((g) => g.round.roundNumber === rounds[i - 1]).map((g) => g.game.endedAt!.getTime()));
    const nextStart = Math.min(...league.filter((g) => g.round.roundNumber === rounds[i]).map((g) => g.game.startedAt!.getTime()));
    expect(nextStart).toBeGreaterThanOrEqual(prevEnd + ROUND_GAP);
  }
  // Within a knockout match, each game starts at least a minute after the last one ended.
  const byMatch = new Map<string, G[]>();
  for (const { game } of played.filter((g) => g.round.type === 'knockout')) byMatch.set(game.pairingId!, [...(byMatch.get(game.pairingId!) ?? []), game]);
  for (const list of byMatch.values()) {
    list.sort((a, b) => a.gameNumber - b.gameNumber);
    for (let i = 1; i < list.length; i++) expect(list[i].startedAt!.getTime()).toBeGreaterThanOrEqual(list[i - 1].endedAt!.getTime() + GAME_GAP);
  }
  const ko = played.filter((g) => g.round.type === 'knockout');
  if (league.length && ko.length) {
    const leagueEnd = Math.max(...league.map((g) => g.game.endedAt!.getTime()));
    const koStart = Math.min(...ko.map((g) => g.game.startedAt!.getTime()));
    expect(koStart - leagueEnd).toBeGreaterThanOrEqual(KNOCKOUT_BREAK_MS);
  }
}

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

    checkTimeline(all);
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

  /** A tournament with four players and the runner on a fake clock. */
  async function setup(tag: string, n = 4) {
    const start = Date.UTC(2033, 0, 1, 10) + Math.floor(Math.random() * 5000) * 7 * 24 * 60 * MIN;
    const clock = { now: start - 3 * 60 * MIN };
    const hub = new GameHub(db, { publish: () => {} }, { now: () => clock.now });
    const scope: string[] = [];
    let seed = 11;
    const rng = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
    const runner = new TournamentRunner(db, hub, { now: () => clock.now, rng, only: () => scope });
    const admin = await ensureUser(db, `${tag}_admin_${run}`, async () => ({ email: `${tag}_admin_${run}@test.local`, username: `${tag}_admin_${run}` }));
    const t = await createTournament(db, admin.id, {
      name: `${tag} ${run}`, maxParticipants: 8, leagueRounds: 2,
      registrationClosesAt: new Date(start - 30 * MIN).toISOString(), startsAt: new Date(start).toISOString(),
    });
    scope.push(t.id);
    await openRegistration(db, admin.id, t.id, 'test');
    const players = [];
    for (let i = 0; i < n; i++) {
      const u = await ensureUser(db, `${tag}_p${i}_${run}`, async () => ({ email: `${tag}_p${i}_${run}@test.local`, username: `${tag}_p${i}_${run}` }));
      await register(db, u.id, t.id);
      players.push(u);
    }
    const status = async () => (await db.select().from(schema.tournaments).where(eq(schema.tournaments.id, t.id)))[0].status;
    const tGames = () =>
      db.select({ game: schema.games, round: schema.tournamentRounds })
        .from(schema.games)
        .innerJoin(schema.pairings, eq(schema.pairings.id, schema.games.pairingId))
        .innerJoin(schema.tournamentRounds, eq(schema.tournamentRounds.id, schema.pairings.roundId))
        .where(eq(schema.tournamentRounds.tournamentId, t.id))
        .orderBy(asc(schema.games.scheduledStart));
    const sessionStart = async (type: 'league' | 'knockout', round: number, slot = 1) => {
      const [row] = await db.select({ at: schema.sessions.startsAt }).from(schema.sessions)
        .innerJoin(schema.tournamentRounds, eq(schema.tournamentRounds.id, schema.sessions.roundId))
        .where(and(eq(schema.tournamentRounds.tournamentId, t.id), eq(schema.tournamentRounds.type, type), eq(schema.tournamentRounds.roundNumber, round), eq(schema.sessions.slot, slot)));
      return row.at.getTime();
    };
    const resignAll = async () => {
      for (const { game } of (await tGames()).filter((g) => g.game.status === 'in_progress')) {
        await hub.resign(game.id, rng() < 0.5 ? game.whitePlayerId : game.blackPlayerId);
      }
    };
    return { start, clock, hub, runner, admin, t, players, status, tGames, sessionStart, resignAll };
  }

  it('games that overrun push the next round back; league and knockout never overlap', async () => {
    const x = await setup('late');
    x.clock.now = x.start - 30 * MIN;
    await x.runner.tick();
    x.clock.now = x.start;
    await x.runner.tick();
    expect((await x.tGames()).filter((g) => g.game.status === 'in_progress')).toHaveLength(2);

    // Round 1 runs 5 minutes past round 2's slot: round 2 waits for it, then starts a minute later.
    x.clock.now = (await x.sessionStart('league', 2)) + 5 * MIN;
    await x.runner.tick();
    expect((await x.tGames()).filter((g) => g.round.roundNumber === 2 && g.round.type === 'league')).toHaveLength(0);
    await x.resignAll();
    await x.runner.tick();
    const r2 = (await x.tGames()).filter((g) => g.round.type === 'league' && g.round.roundNumber === 2);
    expect(r2).toHaveLength(2);
    expect(r2.every((g) => g.game.scheduledStart!.getTime() === x.clock.now + ROUND_GAP)).toBe(true);
    expect(r2.every((g) => g.game.status === 'scheduled')).toBe(true);

    // Round 2 runs into the knockout's slot: no knockout game exists until it's over,
    // and then the first one waits out the full break.
    x.clock.now += ROUND_GAP;
    await x.runner.tick();
    x.clock.now = (await x.sessionStart('knockout', 1)) + 2 * MIN;
    await x.runner.tick();
    expect((await x.tGames()).filter((g) => g.round.type === 'knockout')).toHaveLength(0);
    expect(await x.status()).toBe('league');
    await x.resignAll();
    await x.runner.tick();
    expect(await x.status()).toBe('knockout');
    const ko = (await x.tGames()).filter((g) => g.round.type === 'knockout');
    expect(ko).toHaveLength(2);
    expect(ko.every((g) => g.game.scheduledStart!.getTime() === x.clock.now + KNOCKOUT_BREAK_MS)).toBe(true);

    // Play it out.
    for (let step = 0; step < 40 && (await x.status()) !== 'completed'; step++) {
      const scheduled = (await x.tGames()).filter((g) => g.game.status === 'scheduled');
      if (scheduled.length) x.clock.now = Math.max(x.clock.now, Math.min(...scheduled.map((g) => g.game.scheduledStart!.getTime())));
      await x.runner.tick();
      x.clock.now += MIN;
      await x.resignAll();
      await x.runner.tick();
    }
    expect(await x.status()).toBe('completed');
    checkTimeline(await x.tGames());
    x.hub.close();
  }, 60_000);

  it('a player still in another tournament game is not started twice', async () => {
    const a = await setup('busyA');
    const b = await setup('busyB', 3);
    // Put player 0 of A into B as well, then line both first rounds up at the same moment.
    await db.insert(schema.registrations).values({ tournamentId: b.t.id, playerId: a.players[0].id, status: 'registered' }).onConflictDoNothing();
    const ida = a.t.id;
    const idb = b.t.id;
    a.clock.now = a.start - 30 * MIN;
    await a.runner.tick();
    b.clock.now = b.start - 30 * MIN;
    await b.runner.tick();
    const g0 = (await b.tGames()).find((g) => g.game.whitePlayerId === a.players[0].id || g.game.blackPlayerId === a.players[0].id);
    expect(g0).toBeDefined();
    const aGame = (await a.tGames()).find((g) => g.game.whitePlayerId === a.players[0].id || g.game.blackPlayerId === a.players[0].id)!;
    // Both games due now. A's runner starts A's game; B's must then wait for it.
    a.clock.now = a.start;
    await a.runner.tick();
    await db.update(schema.games).set({ scheduledStart: new Date(b.clock.now) }).where(eq(schema.games.id, g0!.game.id));
    await b.runner.tick();
    const [stillWaiting] = await db.select().from(schema.games).where(eq(schema.games.id, g0!.game.id));
    expect(stillWaiting.status).toBe('scheduled');
    await a.hub.resign(aGame.game.id, aGame.game.whitePlayerId);
    await b.runner.tick();
    const [started] = await db.select().from(schema.games).where(eq(schema.games.id, g0!.game.id));
    expect(started.status).toBe('in_progress');
    expect(ida).not.toBe(idb);
    a.hub.close();
    b.hub.close();
  });

  it('cancelling stops live games and calls off scheduled ones', async () => {
    const x = await setup('cancel');
    x.clock.now = x.start - 30 * MIN;
    await x.runner.tick();
    x.clock.now = x.start;
    await x.runner.tick();
    await cancelTournament(db, x.admin.id, x.t.id, '');
    await x.runner.tick();
    const gs = await x.tGames();
    expect(gs.length).toBeGreaterThan(0);
    expect(gs.every((g) => g.game.status === 'aborted')).toBe(true);
    x.hub.close();
  });

  it('ends the tournament when disqualifications leave fewer than two players', async () => {
    const x = await setup('dq');
    x.clock.now = x.start - 30 * MIN;
    await x.runner.tick();
    x.clock.now = x.start;
    await x.runner.tick();
    await x.resignAll();
    await db.update(schema.registrations).set({ status: 'disqualified' })
      .where(and(eq(schema.registrations.tournamentId, x.t.id), inArray(schema.registrations.playerId, x.players.slice(1).map((p) => p.id))));
    await x.runner.tick();
    expect(await x.status()).toBe('completed');
    const held = await db.select().from(schema.reservations).where(eq(schema.reservations.tournamentId, x.t.id));
    expect(held.every((r) => r.status === 'released')).toBe(true);
    x.hub.close();
  });

  it('a league game neither player turned up for counts as a loss for both, with no admin step', async () => {
    const x = await setup('noshow');
    x.clock.now = x.start - 30 * MIN;
    await x.runner.tick();
    x.clock.now = x.start;
    await x.runner.tick();
    const [gone, played] = (await x.tGames()).filter((g) => g.game.status === 'in_progress');
    // Nobody came back within the window: the server ends it as abandoned with no result.
    await x.hub.abort(gone.game.id);
    await db.update(schema.games).set({ termination: 'abandoned' }).where(eq(schema.games.id, gone.game.id));
    await x.hub.resign(played.game.id, played.game.whitePlayerId);
    await x.runner.tick();
    // Settled already: not waiting for an admin, and round 2 is paired.
    expect((await abortedTournamentGames(db)).map((g) => g.id)).not.toContain(gone.game.id);
    expect((await x.tGames()).filter((g) => g.round.roundNumber === 2 && g.round.type === 'league')).toHaveLength(2);
    const table = await db.select().from(schema.standings).where(eq(schema.standings.tournamentId, x.t.id));
    for (const id of [gone.game.whitePlayerId, gone.game.blackPlayerId]) {
      expect(table.find((r) => r.playerId === id)).toMatchObject({ points: 0, gamesPlayed: 1 });
    }
    expect(table.every((r) => r.gamesPlayed === 1)).toBe(true);
    x.hub.close();
  });

  it('a knockout match with an aborted game waits for an admin result, then carries on', async () => {
    const x = await setup('settle');
    const step = async () => {
      const scheduled = (await x.tGames()).filter((g) => g.game.status === 'scheduled');
      if (scheduled.length) x.clock.now = Math.max(x.clock.now, Math.min(...scheduled.map((g) => g.game.scheduledStart!.getTime())));
      await x.runner.tick();
    };
    x.clock.now = x.start - 30 * MIN;
    await x.runner.tick();
    for (let i = 0; i < 10 && (await x.status()) !== 'knockout'; i++) {
      await step();
      x.clock.now += MIN;
      await x.resignAll();
      await x.runner.tick();
    }
    expect(await x.status()).toBe('knockout');
    await step();
    const [first] = (await x.tGames()).filter((g) => g.round.type === 'knockout' && g.game.status === 'in_progress');
    // Both players vanish: the game is aborted with no result.
    await x.hub.abort(first.game.id);
    await x.runner.tick();
    expect((await x.tGames()).filter((g) => g.game.pairingId === first.game.pairingId)).toHaveLength(1);
    expect((await abortedTournamentGames(db)).map((g) => g.id)).toContain(first.game.id);
    await settleAbortedGame(db, first.game.id, '1-0');
    await expect(settleAbortedGame(db, first.game.id, '1-0')).rejects.toMatchObject({ status: 409 });
    await x.runner.tick();
    const next = (await x.tGames()).filter((g) => g.game.pairingId === first.game.pairingId);
    expect(next).toHaveLength(2);
    expect(next[1].game.gameNumber).toBe(2);
    x.hub.close();
  });

  it('quick games bring the schedule forward: 1 minute between games and rounds, 10 minutes before the knockout', async () => {
    const x = await setup('quick');
    x.clock.now = x.start - 30 * MIN;
    await x.runner.tick();
    x.clock.now = x.start;
    await x.runner.tick();
    // Round 1 is over after 4 minutes: round 2 starts a minute later, not at its planned slot.
    const plannedR2 = await x.sessionStart('league', 2);
    const plannedKo = await x.sessionStart('knockout', 1);
    x.clock.now += 4 * MIN;
    await x.resignAll();
    await x.runner.tick();
    const r2Start = x.clock.now + ROUND_GAP;
    expect(r2Start).toBeLessThan(plannedR2);
    expect(await x.sessionStart('league', 2)).toBe(r2Start);
    const r2 = (await x.tGames()).filter((g) => g.round.type === 'league' && g.round.roundNumber === 2);
    expect(r2.every((g) => g.game.scheduledStart!.getTime() === r2Start)).toBe(true);
    // The rest of the schedule moved up by the same amount.
    expect(plannedKo - (await x.sessionStart('knockout', 1))).toBe(plannedR2 - r2Start);

    x.clock.now = r2Start;
    await x.runner.tick();
    x.clock.now += 3 * MIN;
    await x.resignAll();
    await x.runner.tick();
    // Knockout: 10 minutes after the league's last game.
    const ko = (await x.tGames()).filter((g) => g.round.type === 'knockout');
    expect(ko).toHaveLength(2);
    expect(ko.every((g) => g.game.scheduledStart!.getTime() === x.clock.now + KNOCKOUT_BREAK_MS)).toBe(true);
    x.clock.now += KNOCKOUT_BREAK_MS;
    await x.runner.tick();
    // One match finishes game 1 early: its game 2 starts a minute later, without waiting for the other.
    const [first] = (await x.tGames()).filter((g) => g.game.status === 'in_progress');
    x.clock.now += 2 * MIN;
    await x.hub.resign(first.game.id, first.game.whitePlayerId);
    await x.runner.tick();
    const g2 = (await x.tGames()).find((g) => g.game.pairingId === first.game.pairingId && g.game.gameNumber === 2)!;
    expect(g2.game.scheduledStart!.getTime()).toBe(x.clock.now + GAME_GAP);
    x.clock.now += GAME_GAP;
    await x.runner.tick();
    expect((await x.tGames()).filter((g) => g.game.status === 'in_progress')).toHaveLength(2);

    // Play it out and check the gaps everywhere.
    for (let step = 0; step < 40 && (await x.status()) !== 'completed'; step++) {
      const scheduled = (await x.tGames()).filter((g) => g.game.status === 'scheduled');
      if (scheduled.length) x.clock.now = Math.max(x.clock.now, Math.min(...scheduled.map((g) => g.game.scheduledStart!.getTime())));
      await x.runner.tick();
      x.clock.now += MIN;
      await x.resignAll();
      await x.runner.tick();
    }
    expect(await x.status()).toBe('completed');
    checkTimeline(await x.tGames());
    x.hub.close();
  }, 60_000);

  it('re-times a tournament still open for registration to the new gaps, keeping reservations', async () => {
    const x = await setup('relay');
    // Make it look like an older tournament: no gaps stored, sessions back to back.
    const { roundGapMinutes: _r, gameGapMinutes: _g, ...old } = x.t.settings;
    await db.update(schema.tournaments).set({ settings: old }).where(eq(schema.tournaments.id, x.t.id));
    const rows = await db.select().from(schema.sessions).where(eq(schema.sessions.tournamentId, x.t.id)).orderBy(asc(schema.sessions.startsAt));
    let t0 = x.start;
    for (const r of rows) {
      const len = r.endsAt.getTime() - r.startsAt.getTime();
      await db.update(schema.sessions).set({ startsAt: new Date(t0), endsAt: new Date(t0 + len) }).where(eq(schema.sessions.id, r.id));
      t0 += len;
    }
    const before = await db.select().from(schema.reservations).where(eq(schema.reservations.tournamentId, x.t.id));
    expect(await relayoutOpenTournaments(db)).toBeGreaterThan(0);
    expect(await x.sessionStart('league', 1)).toBe(x.start);
    expect(await x.sessionStart('league', 2)).toBe(x.start + 30 * MIN + ROUND_GAP);
    expect((await x.sessionStart('knockout', 1, 2)) - (await x.sessionStart('knockout', 1, 1))).toBe(30 * MIN + GAME_GAP);
    const after = await db.select().from(schema.reservations).where(eq(schema.reservations.tournamentId, x.t.id));
    expect(after.map((r) => r.id).sort()).toEqual(before.map((r) => r.id).sort());
    // Running it again changes nothing for this tournament.
    const again = await db.select().from(schema.sessions).where(eq(schema.sessions.tournamentId, x.t.id));
    await relayoutOpenTournaments(db);
    const third = await db.select().from(schema.sessions).where(eq(schema.sessions.tournamentId, x.t.id));
    expect(third.map((r) => [r.id, r.startsAt.getTime()]).sort()).toEqual(again.map((r) => [r.id, r.startsAt.getTime()]).sort());
    x.hub.close();
  });

  it('admins can bring the rest of a tournament forward between rounds', async () => {
    const x = await setup('fwd');
    x.clock.now = x.start - 30 * MIN;
    await x.runner.tick();
    x.clock.now = x.start;
    await x.runner.tick();
    // Not while games are being played.
    await expect(bringForward(db, x.admin.id, x.t.id, '', x.clock.now)).rejects.toMatchObject({ status: 409 });
    // Play the league out; the knockout then waits out its 10-minute break.
    for (let r = 0; r < 2; r++) {
      x.clock.now += MIN;
      await x.resignAll();
      await x.runner.tick();
      if (r === 1) break;
      const next = (await x.tGames()).filter((g) => g.game.status === 'scheduled');
      x.clock.now = Math.min(...next.map((g) => g.game.scheduledStart!.getTime()));
      await x.runner.tick();
    }
    expect(await x.status()).toBe('knockout');
    const g1 = await x.sessionStart('knockout', 1, 1);
    const g2 = await x.sessionStart('knockout', 1, 2);
    const res = await bringForward(db, x.admin.id, x.t.id, '', x.clock.now);
    const target = x.clock.now + 5 * MIN;
    expect(await x.sessionStart('knockout', 1, 1)).toBe(target);
    // Later sessions keep their spacing.
    expect((await x.sessionStart('knockout', 1, 2)) - target).toBe(g2 - g1);
    expect(res.minutes).toBe(Math.round((g1 - target) / MIN));
    const ko = (await x.tGames()).filter((g) => g.round.type === 'knockout');
    expect(ko.every((g) => g.game.scheduledStart!.getTime() === target)).toBe(true);
    // And the runner starts them at the new time.
    x.clock.now = target;
    await x.runner.tick();
    expect((await x.tGames()).filter((g) => g.round.type === 'knockout' && g.game.status === 'in_progress')).toHaveLength(2);
    x.hub.close();
  });
});
