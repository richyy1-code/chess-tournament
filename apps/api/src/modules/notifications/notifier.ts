import { and, desc, eq, gt, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { schema, type Db } from '@ct/database';
import type { AppNotification } from '@ct/shared-types';

const { notifications, games, pairings, tournamentRounds, tournaments, registrations, standings, users, fairPlayReports, appeals } = schema;
const w = alias(users, 'w');
const b = alias(users, 'b');
const MIN = 60_000;
/** How long before a tournament starts its players are reminded (on the site and by email). */
export const REMINDER_MINUTES = 15;

type Draft = { userId: string; key: string; message: string; link?: string; at?: Date };

/**
 * In-app notifications. Each pass looks at what changed recently and files
 * a notice per player; a (user, key) unique constraint makes sure each one
 * is sent once, so passes are idempotent and safe after restarts.
 */
export class Notifier {
  private db: Db;
  private now: () => number;
  private push: (userId: string, n: AppNotification, key: string | null) => void;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(db: Db, opts: { now?: () => number; push?: (userId: string, n: AppNotification, key: string | null) => void } = {}) {
    this.db = db;
    this.now = opts.now ?? Date.now;
    this.push = opts.push ?? (() => {});
  }

  startLoop(ms = 15_000) {
    this.timer = setInterval(() => void this.scan().catch((e) => console.error('notifier failed', e)), ms);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
  }

  async scan() {
    if (this.running) return;
    this.running = true;
    try {
      const now = new Date(this.now());
      const since = new Date(this.now() - 60 * MIN);
      const drafts = [
        ...(await this.startingSoon(now)),
        ...(await this.games(now, since)),
        ...(await this.tournamentNews(since)),
        ...(await this.fairPlay(since)),
        ...(await this.welcomes(since)),
      ];
      await this.send(drafts);
    } finally {
      this.running = false;
    }
  }

  private async send(drafts: Draft[]) {
    for (let i = 0; i < drafts.length; i += 200) {
      const rows = await this.db.insert(notifications).values(drafts.slice(i, i + 200))
        .onConflictDoNothing({ target: [notifications.userId, notifications.key] }).returning();
      for (const r of rows) this.push(r.userId, toView(r), r.key);
    }
  }

  /** 15 minutes before a tournament begins, each registered player hears about it (also emailed). */
  private async startingSoon(now: Date): Promise<Draft[]> {
    const rows = await this.db.select({ id: tournaments.id, name: tournaments.name, startsAt: tournaments.startsAt, playerId: registrations.playerId })
      .from(tournaments).innerJoin(registrations, eq(registrations.tournamentId, tournaments.id))
      .where(and(inArray(tournaments.status, ['registration_open', 'registration_closed']), eq(registrations.status, 'registered'),
        gt(tournaments.startsAt, now), lte(tournaments.startsAt, new Date(now.getTime() + REMINDER_MINUTES * MIN))));
    return rows.map((r) => ({ userId: r.playerId, key: `t:${r.id}:soon`, message: `${r.name} starts in ${REMINDER_MINUTES} minutes. Be ready a few minutes early.`, link: `/tournaments/${r.id}`, at: r.startsAt }));
  }

  private async games(now: Date, since: Date): Promise<Draft[]> {
    const base = () => this.db.select({
      id: games.id, kind: games.kind, gameNumber: games.gameNumber, status: games.status, result: games.result,
      scheduledStart: games.scheduledStart, endedAt: games.endedAt,
      whiteId: games.whitePlayerId, blackId: games.blackPlayerId, white: w.username, black: b.username,
      tournament: tournaments.name, roundType: tournamentRounds.type, roundNumber: tournamentRounds.roundNumber,
    }).from(games)
      .innerJoin(w, eq(w.id, games.whitePlayerId))
      .innerJoin(b, eq(b.id, games.blackPlayerId))
      .innerJoin(pairings, eq(pairings.id, games.pairingId))
      .innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .innerJoin(tournaments, eq(tournaments.id, tournamentRounds.tournamentId));

    const out: Draft[] = [];
    const label = (g: { kind: string; gameNumber: number; tournament: string; roundType: string; roundNumber: number }) =>
      g.kind === 'armageddon' ? `${g.tournament}, Armageddon`
        : g.roundType === 'league' ? `${g.tournament}, round ${g.roundNumber}`
          : `${g.tournament}, knockout round ${g.roundNumber} game ${g.gameNumber}`;
    const each = (g: { whiteId: string; blackId: string; white: string; black: string }, fn: (me: 'white' | 'black', opp: string, userId: string) => void) => {
      fn('white', g.black, g.whiteId);
      fn('black', g.white, g.blackId);
    };

    // Newly scheduled games in the next week.
    const upcoming = await base().where(and(eq(games.status, 'scheduled'), gt(games.scheduledStart, now), lte(games.scheduledStart, new Date(now.getTime() + 7 * 24 * 60 * MIN))));
    for (const g of upcoming) {
      each(g, (me, opp, userId) => {
        out.push({ userId, key: `game:${g.id}:scheduled`, message: `${label(g)}: you play ${me === 'white' ? 'White' : 'Black'} against ${opp}.`, link: `/games/${g.id}`, at: g.scheduledStart! });
        if (g.scheduledStart!.getTime() - now.getTime() <= 5 * MIN) {
          out.push({ userId, key: `game:${g.id}:soon`, message: `Your game against ${opp} starts in a few minutes.`, link: `/games/${g.id}`, at: g.scheduledStart! });
        }
      });
    }
    // Started (in case the player missed the reminder).
    const live = await base().where(and(eq(games.status, 'in_progress'), gte(games.scheduledStart, since)));
    for (const g of live) each(g, (_me, opp, userId) => out.push({ userId, key: `game:${g.id}:live`, message: `Your game against ${opp} has started. Your clock is running.`, link: `/games/${g.id}` }));
    // Results.
    const done = await base().where(and(eq(games.status, 'completed'), gte(games.endedAt, since)));
    for (const g of done) {
      each(g, (me, opp, userId) => {
        const won = (g.result === '1-0') === (me === 'white');
        const text = g.result === '1/2-1/2' ? `Draw against ${opp}` : won ? `You beat ${opp}` : `You lost to ${opp}`;
        out.push({ userId, key: `game:${g.id}:result`, message: `${text} (${label(g)}). Review the game with Stockfish.`, link: `/games/${g.id}/review` });
      });
    }
    return out;
  }

  /** New accounts: a welcome with how to get notifications (also emailed, see server.ts). */
  private async welcomes(since: Date): Promise<Draft[]> {
    const fresh = await this.db.select({ id: users.id }).from(users).where(gte(users.createdAt, since));
    return fresh.map((u) => ({
      userId: u.id, key: 'welcome',
      message: 'Welcome! Open this bell and tap "Turn on notifications" so you hear when your games start, even with the site closed.',
    }));
  }

  private async tournamentNews(since: Date): Promise<Draft[]> {
    const out: Draft[] = [];
    const changed = await this.db.select({ id: tournaments.id, name: tournaments.name, status: tournaments.status })
      .from(tournaments).where(and(gte(tournaments.updatedAt, since), inArray(tournaments.status, ['league', 'knockout', 'completed', 'cancelled'])));
    if (!changed.length) return out;
    const ids = changed.map((t) => t.id);
    const regs = await this.db.select({ tournamentId: registrations.tournamentId, playerId: registrations.playerId })
      .from(registrations).where(and(inArray(registrations.tournamentId, ids), inArray(registrations.status, ['registered', 'disqualified'])));
    const table = await this.db.select({ tournamentId: standings.tournamentId, playerId: standings.playerId, qualified: standings.qualified, rank: standings.rank })
      .from(standings).where(inArray(standings.tournamentId, ids));
    // Knockout matches already decided.
    const ko = await this.db.select({ id: pairings.id, tournamentId: tournamentRounds.tournamentId, round: tournamentRounds.roundNumber, white: pairings.whitePlayerId, black: pairings.blackPlayerId, winner: pairings.winnerId })
      .from(pairings).innerJoin(tournamentRounds, eq(tournamentRounds.id, pairings.roundId))
      .where(and(inArray(tournamentRounds.tournamentId, ids), eq(tournamentRounds.type, 'knockout')));

    for (const t of changed) {
      const players = regs.filter((r) => r.tournamentId === t.id).map((r) => r.playerId);
      const link = `/tournaments/${t.id}`;
      for (const userId of players) {
        if (t.status === 'cancelled') out.push({ userId, key: `t:${t.id}:cancelled`, message: `${t.name} was cancelled.`, link });
        if (t.status !== 'cancelled') out.push({ userId, key: `t:${t.id}:started`, message: `${t.name} has started. Check your schedule.`, link });
        const s = table.find((x) => x.tournamentId === t.id && x.playerId === userId);
        if ((t.status === 'knockout' || t.status === 'completed') && s) {
          out.push(s.qualified
            ? { userId, key: `t:${t.id}:qualified`, message: `You qualified for the knockout of ${t.name}${s.rank ? ` (league place ${s.rank})` : ''}.`, link }
            : { userId, key: `t:${t.id}:league_over`, message: `The league in ${t.name} is over${s.rank ? `. You finished ${ordinal(s.rank)}` : ''}.`, link });
        }
      }
      const mine = ko.filter((p) => p.tournamentId === t.id && p.winner);
      for (const p of mine) {
        const loser = p.winner === p.white ? p.black : p.white;
        if (loser) out.push({ userId: loser, key: `ko:${p.id}:out`, message: `You're out of ${t.name} (knockout round ${p.round}). Thanks for playing.`, link });
      }
      if (t.status === 'completed' && mine.length) {
        const last = Math.max(...mine.map((p) => p.round));
        const final = mine.filter((p) => p.round === last);
        if (final.length === 1 && final[0].winner) {
          for (const userId of players) {
            out.push(userId === final[0].winner
              ? { userId, key: `t:${t.id}:champion`, message: `You won ${t.name}. Congratulations!`, link }
              : { userId, key: `t:${t.id}:completed`, message: `${t.name} is over.`, link });
          }
        }
      }
    }
    return out;
  }

  private async fairPlay(since: Date): Promise<Draft[]> {
    const out: Draft[] = [];
    const upheld = await this.db.select({ id: fairPlayReports.id, playerId: fairPlayReports.playerId })
      .from(fairPlayReports).where(and(eq(fairPlayReports.status, 'upheld'), gte(fairPlayReports.reviewedAt, since)));
    for (const r of upheld) out.push({ userId: r.playerId, key: `fp:${r.id}:upheld`, message: 'An admin made a fair-play decision about one of your games. You can read it and appeal on your profile.', link: '/profile' });
    const decided = await this.db.select({ id: appeals.id, playerId: appeals.playerId, decision: appeals.decision })
      .from(appeals).where(gte(appeals.decidedAt, since));
    for (const a of decided) out.push({ userId: a.playerId, key: `appeal:${a.id}:decided`, message: `Your appeal was ${a.decision?.startsWith('granted') ? 'granted' : 'denied'}.`, link: '/profile' });
    return out;
  }
}

function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

export function toView(r: typeof notifications.$inferSelect): AppNotification {
  return { id: r.id, message: r.message, link: r.link, at: r.at?.toISOString() ?? null, read: !!r.readAt, createdAt: r.createdAt.toISOString() };
}

export async function listNotifications(db: Db, userId: string) {
  const rows = await db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt)).limit(40);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return { unread: n, items: rows.map(toView) };
}

export async function markRead(db: Db, userId: string, ids?: string[]) {
  await db.update(notifications).set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt), ids?.length ? inArray(notifications.id, ids) : undefined));
}

