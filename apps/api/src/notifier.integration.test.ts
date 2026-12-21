import { describe, it, expect, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';
import type { AppNotification } from '@ct/shared-types';
import { Notifier, listNotifications, markRead } from './modules/notifications/notifier.ts';
import { WebPush } from './modules/notifications/webpush.ts';
import { createTournament } from './modules/tournaments/tournaments.service.ts';
import { ensureUser } from './modules/users/users.service.ts';

const url = process.env.DATABASE_URL;
const { db, pool } = url ? createDb(url) : ({} as ReturnType<typeof createDb>);
const run = Math.random().toString(36).slice(2, 8);
const MIN = 60_000;

describe.skipIf(!url)('notifications (integration)', () => {
  afterAll(() => pool.end());

  it('tells players about their games, results and tournament news, once each', async () => {
    const mk = (n: string) => ensureUser(db, `n_${n}_${run}`, async () => ({ email: `n_${n}_${run}@test.local`, username: `n_${n}_${run}` }));
    const [a, b] = [await mk('a'), await mk('b')];
    // New-account welcomes are tested with the welcome email.
    const pushed: [string, AppNotification][] = [];
    let now = Date.now();
    const notifier = new Notifier(db, { now: () => now, push: (u, n, key) => key !== 'welcome' && pushed.push([u, n]) });

    const t = await createTournament(db, a.id, {
      name: `Notify ${run}`, maxParticipants: 4,
      registrationClosesAt: new Date(now + 60 * MIN).toISOString(), startsAt: new Date(now + 120 * MIN).toISOString(),
    });
    for (const p of [a, b]) await db.insert(schema.registrations).values({ tournamentId: t.id, playerId: p.id });
    const [round] = await db.insert(schema.tournamentRounds).values({ tournamentId: t.id, type: 'league', roundNumber: 1 }).returning();
    const [p] = await db.insert(schema.pairings).values({ roundId: round.id, boardNumber: 1, whitePlayerId: a.id, blackPlayerId: b.id }).returning();
    const [g] = await db.insert(schema.games).values({
      pairingId: p.id, kind: 'league', timeControl: { white: 900, black: 900, increment: 0 }, whitePlayerId: a.id, blackPlayerId: b.id,
      whiteMs: 900_000, blackMs: 900_000, scheduledStart: new Date(now + 30 * MIN),
    }).returning();

    await notifier.scan();
    const forA = () => pushed.filter(([u]) => u === a.id).map(([, n]) => n.message);
    expect(forA()).toEqual([`Notify ${run}, round 1: you play White against n_b_${run}.`]);
    expect(pushed.find(([u]) => u === b.id)?.[1]).toMatchObject({ link: `/games/${g.id}`, at: new Date(now + 30 * MIN).toISOString() });

    // Five minutes before: a reminder. Scanning again sends nothing new.
    now += 26 * MIN;
    await notifier.scan();
    await notifier.scan();
    expect(forA()).toHaveLength(2);
    expect(forA()[1]).toMatch(/starts in a few minutes/);

    // The tournament starts and the game ends.
    await db.update(schema.tournaments).set({ status: 'league', updatedAt: new Date(now) }).where(eq(schema.tournaments.id, t.id));
    await db.update(schema.games).set({ status: 'completed', result: '0-1', termination: 'resignation', endedAt: new Date(now + 10 * MIN) }).where(eq(schema.games.id, g.id));
    now += 11 * MIN;
    await notifier.scan();
    expect(forA()).toContain(`Notify ${run} has started. Check your schedule.`);
    expect(forA().some((m) => m.startsWith(`You lost to n_b_${run}`))).toBe(true);
    expect(pushed.some(([u, n]) => u === b.id && n.message.startsWith(`You beat n_a_${run}`))).toBe(true);

    const list = await listNotifications(db, a.id);
    // Four game notices plus the welcome for a new account.
    expect(list.unread).toBe(5);
    expect(list.items.some((n) => n.message.startsWith('Welcome!'))).toBe(true);
    await markRead(db, a.id, [list.items[0].id]);
    expect((await listNotifications(db, a.id)).unread).toBe(4);
    await markRead(db, a.id);
    expect((await listNotifications(db, a.id)).unread).toBe(0);
  });

  it('sends device notifications to every subscribed device and forgets expired ones', async () => {
    const u = await ensureUser(db, `n_push_${run}`, async () => ({ email: `n_push_${run}@test.local`, username: `n_push_${run}` }));
    const sent: { endpoint: string; body: string }[] = [];
    const push = new WebPush(db, { publicKey: 'BPublicKeyForTests000000000000', privateKey: 'private-key-for-tests-0000', subject: 'https://example.test' }, async (sub, body) => {
      sent.push({ endpoint: sub.endpoint, body });
      if (sub.endpoint.endsWith('/gone')) throw Object.assign(new Error('gone'), { statusCode: 410 });
    });
    const keys = { p256dh: 'BKeyKeyKeyKeyKeyKeyKey', auth: 'authauthauth' };
    await push.subscribe(u.id, { endpoint: `https://push.example.test/${run}/phone`, keys });
    await push.subscribe(u.id, { endpoint: `https://push.example.test/${run}/gone`, keys });
    await push.subscribe(u.id, { endpoint: `https://push.example.test/${run}/phone`, keys }); // again: no duplicate
    await expect(push.subscribe(u.id, { endpoint: 'http://insecure.test/x', keys })).rejects.toThrow();

    await push.notify(u.id, { id: 'n1', message: 'Your game starts in a few minutes.', link: '/games/abc', at: null, read: false, createdAt: new Date().toISOString() } as AppNotification);
    expect(sent).toHaveLength(2);
    expect(JSON.parse(sent[0].body)).toMatchObject({ title: 'Chess Tournament', body: 'Your game starts in a few minutes.', link: '/games/abc', tag: 'n1' });
    const left = await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, u.id));
    expect(left.map((r) => r.endpoint)).toEqual([`https://push.example.test/${run}/phone`]);

    await push.unsubscribe(u.id, `https://push.example.test/${run}/phone`);
    expect(await db.select().from(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.userId, u.id))).toHaveLength(0);
  });
});
