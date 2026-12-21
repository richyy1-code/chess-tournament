import { describe, it, expect, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';
import { Mailer, type OutgoingEmail } from './modules/notifications/email.ts';
import { Notifier } from './modules/notifications/notifier.ts';
import { createTournament } from './modules/tournaments/tournaments.service.ts';
import { ensureUser } from './modules/users/users.service.ts';

const url = process.env.DATABASE_URL;
const { db, pool } = url ? createDb(url) : ({} as ReturnType<typeof createDb>);
const run = Math.random().toString(36).slice(2, 8);
const MIN = 60_000;

describe.skipIf(!url)('email notifications (integration)', () => {
  afterAll(() => pool.end());

  it('emails registration and game notices, respects opt-out and the daily limit', async () => {
    const mk = (n: string) => ensureUser(db, `e_${n}_${run}`, async () => ({ email: `e_${n}_${run}@mail-${run}.com`, username: `e_${n}_${run}` }));
    const [a, b] = [await mk('a'), await mk('b')];
    const sent: OutgoingEmail[] = [];
    const now = Date.now();
    const mailer = new Mailer(db, async (m) => void sent.push(m), { siteUrl: 'https://site.example/app/', dailyLimit: 3 });
    const pending: Promise<unknown>[] = [];
    const notifier = new Notifier(db, { now: () => now, push: (u, n, key) => pending.push(mailer.notify(u, n, key)) });

    const t = await createTournament(db, a.id, {
      name: `Mail ${run}`, maxParticipants: 4,
      registrationClosesAt: new Date(now + 60 * MIN).toISOString(), startsAt: new Date(now + 120 * MIN).toISOString(),
    });
    await db.update(schema.tournaments).set({ status: 'registration_open' }).where(eq(schema.tournaments.id, t.id));
    // b turned emails off.
    await db.update(schema.users).set({ emailNotifications: false }).where(eq(schema.users.id, b.id));
    for (const p of [a, b]) await db.insert(schema.registrations).values({ tournamentId: t.id, playerId: p.id });
    await notifier.scan();
    await Promise.all(pending);
    const mine = sent.filter((m) => m.to.email === a.email);
    expect(mine).toHaveLength(1);
    expect(mine[0].subject).toBe("You're registered");
    expect(mine[0].text).toContain(`https://site.example/app/tournaments/${t.id}`);
    expect(sent.some((m) => m.to.email === b.email)).toBe(false);

    // Daily limit: at most 3 a day for this mailer, the rest stay in-app.
    const n = { id: 'x', message: 'm', link: null, at: null, read: false, createdAt: new Date().toISOString() };
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await mailer.notify(a.id, n, `game:${i}:soon`));
    expect(results).toEqual([true, true, false, false]);
  });
});
