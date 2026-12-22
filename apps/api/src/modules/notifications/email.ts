import { eq } from 'drizzle-orm';
import type { AppNotification } from '@ct/shared-types';
import { schema, type Db } from '@ct/database';

const { users, playerProfiles, tournaments } = schema;

/** One outgoing email, already rendered. */
export interface OutgoingEmail {
  to: { email: string; name?: string };
  subject: string;
  html: string;
  text: string;
}

export type EmailTransport = (mail: OutgoingEmail) => Promise<void>;

/**
 * Brevo's transactional email API (free plan: 300 emails a day).
 * The sender must be a verified sender in Brevo (Senders, domains & dedicated IPs > Senders).
 */
export function brevoTransport(opts: { apiKey: string; from: string; fromName: string; fetch?: typeof fetch }): EmailTransport {
  const f = opts.fetch ?? fetch;
  return async (mail) => {
    const res = await f('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': opts.apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: opts.from, name: opts.fromName },
        to: [mail.to],
        subject: mail.subject,
        htmlContent: mail.html,
        textContent: mail.text,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Brevo ${res.status}: ${detail.slice(0, 300)}`);
    }
  };
}

/** Addresses that can't receive mail (test and dev sign-ins): skipped so they don't burn the quota. */
export function deliverable(email: string) {
  return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email) && !/\.(local|test|invalid|example)$|@example\.(com|org|net)$/i.test(email);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** An announcement email: the admin's own words, a button to the site, and how to opt out. */
export function renderAnnouncement(opts: { username: string; subject: string; message: string; siteUrl: string; url?: string; button?: string }) {
  const url = opts.url ?? opts.siteUrl;
  const button = opts.button ?? 'Open Chess Tournament';
  const paras = opts.message.trim().split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const text = [`Hi ${opts.username},`, '', opts.message.trim(), '', `${button}: ${url}`, '',
    "Don't want these emails? Open the bell icon on the site and turn off email."].join('\n');
  const body = paras.map((p) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.5">${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f6f3ec;font-family:Georgia,serif;color:#1e1b17">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#2f6b4f;margin:0 0 18px">Chess Tournament</p>
<div style="background:#fff;border:1px solid #e3ddd0;border-radius:12px;padding:22px">
<p style="margin:0 0 14px;font-size:15px">Hi ${esc(opts.username)},</p>
${body}
<a href="${esc(url)}" style="display:inline-block;margin-top:4px;background:#2f6b4f;color:#fff;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold;font-size:14px;padding:10px 18px;border-radius:8px">${esc(button)}</a>
</div>
<p style="font-family:Arial,sans-serif;font-size:12px;color:#7a7368;margin:18px 4px 0">You get this because you have an account on Chess Tournament. To stop these emails, open the bell icon on the <a href="${esc(opts.siteUrl)}" style="color:#7a7368">site</a> and turn off email.</p>
</div></body></html>`;
  return { subject: opts.subject, html, text };
}

/** The welcome email's text: why notifications matter and how to turn them on on each device. */
export const WELCOME_MESSAGE = [
  "Welcome to Chess Tournament! Tournament games start at set times and your clock runs whether you're at the board or not, so turn on notifications to hear when your game starts.",
  'On a computer (Chrome, Edge, Firefox or Safari): open the site, click the bell at the top, tap "Turn on notifications" and choose Allow when your browser asks.',
  'On Android: open the site in Chrome, tap the bell, tap "Turn on notifications" and choose Allow.',
  'On iPhone or iPad: open the site in Safari, tap the Share button, then "Add to Home Screen". Open Chess Tournament from the new icon on your home screen, tap the bell, tap "Turn on notifications" and choose Allow. (Apple only allows notifications from the home screen app.)',
  'Do this on every device you play on. You can turn them off from the same bell at any time.',
].join('\n\n');

export interface AnnouncementResult {
  sent: number;
  failed: number;
  /** Players left out because the day's email limit was reached. */
  overLimit: number;
}

/**
 * Sends admin announcements by email. Nothing here runs on its own: an admin
 * writes the message and presses send. Players who turned email off and test
 * addresses are skipped, and a daily cap keeps under Brevo's free 300.
 */
export class Announcer {
  private db: Db;
  private transport: EmailTransport;
  private siteUrl: string;
  private dailyLimit: number;
  private now: () => number;
  private day = '';
  private sentToday = 0;

  constructor(db: Db, transport: EmailTransport, opts: { siteUrl: string; dailyLimit?: number; now?: () => number }) {
    this.db = db;
    this.transport = transport;
    this.siteUrl = opts.siteUrl.replace(/\/$/, '') + '/';
    this.dailyLimit = opts.dailyLimit ?? 280;
    this.now = opts.now ?? Date.now;
  }

  /** How many players would get it right now. */
  async recipients() {
    const rows = await this.db.select({ id: users.id, email: users.email, username: users.username })
      .from(users).where(eq(users.emailNotifications, true));
    return rows.filter((u) => deliverable(u.email));
  }

  remainingToday() {
    this.roll();
    return Math.max(0, this.dailyLimit - this.sentToday);
  }

  /** Sends to every opted-in player, or only to `onlyUserId` for a test. */
  async send(input: { subject: string; message: string; onlyUserId?: string }): Promise<AnnouncementResult> {
    let list = await this.recipients();
    if (input.onlyUserId) {
      const [me] = await this.db.select({ id: users.id, email: users.email, username: users.username }).from(users).where(eq(users.id, input.onlyUserId));
      list = me && deliverable(me.email) ? [me] : [];
    }
    const room = this.remainingToday();
    const now = list.slice(0, room);
    const result: AnnouncementResult = { sent: 0, failed: 0, overLimit: list.length - now.length };
    this.sentToday += now.length;
    // A few at a time: quick for a club-sized list, gentle on the API.
    for (let i = 0; i < now.length; i += 5) {
      await Promise.all(now.slice(i, i + 5).map(async (u) => {
        try {
          await this.transport({ to: { email: u.email, name: u.username }, ...renderAnnouncement({ username: u.username, subject: input.subject, message: input.message, siteUrl: this.siteUrl }) });
          result.sent++;
        } catch (e) {
          result.failed++;
          this.sentToday--;
          console.error('announcement email failed', (e as Error).message);
        }
      }));
    }
    return result;
  }

  /**
   * The one automatic email: a tournament is about to begin. Called for the
   * notifier's "t:<id>:soon" notice, which is filed once per player.
   */
  async tournamentReminder(userId: string, n: AppNotification, tournamentId: string): Promise<boolean> {
    const [u] = await this.db.select({ email: users.email, username: users.username, on: users.emailNotifications, zone: playerProfiles.timeZone })
      .from(users).leftJoin(playerProfiles, eq(playerProfiles.userId, users.id)).where(eq(users.id, userId));
    if (!u?.on || !deliverable(u.email)) return false;
    if (this.remainingToday() <= 0) {
      console.warn('Email limit reached: tournament reminder stays in-app');
      return false;
    }
    const [t] = await this.db.select({ name: tournaments.name }).from(tournaments).where(eq(tournaments.id, tournamentId));
    if (!t) return false;
    const tournamentName = t.name;
    this.sentToday++;
    const when = n.at ? formatWhen(n.at, u.zone ?? 'UTC') : null;
    const message = `${tournamentName} starts ${when ? `at ${when}` : 'in 15 minutes'}. Be on the site a few minutes early: games start on time and your clock runs whether you're there or not.\n\nOpen the tournament page to see your first opponent, and keep the site open (or turn on notifications from the bell) so you don't miss your game.`;
    try {
      await this.transport({ to: { email: u.email, name: u.username }, ...renderAnnouncement({
        username: u.username, subject: `${tournamentName} starts in 15 minutes`, message, siteUrl: this.siteUrl,
        url: n.link ? this.siteUrl + n.link.replace(/^\//, '') : undefined, button: 'Open the tournament',
      }) });
      return true;
    } catch (e) {
      this.sentToday--;
      throw e;
    }
  }

  /**
   * Sent once to each new player (the notifier's "welcome" notice): how to
   * get game notifications on their phone or computer.
   */
  async welcome(userId: string): Promise<boolean> {
    const [u] = await this.db.select({ email: users.email, username: users.username, on: users.emailNotifications }).from(users).where(eq(users.id, userId));
    if (!u?.on || !deliverable(u.email)) return false;
    if (this.remainingToday() <= 0) {
      console.warn('Email limit reached: welcome email skipped');
      return false;
    }
    this.sentToday++;
    try {
      await this.transport({ to: { email: u.email, name: u.username }, ...renderAnnouncement({
        username: u.username, subject: 'Welcome to Chess Tournament: turn on game notifications',
        message: WELCOME_MESSAGE, siteUrl: this.siteUrl, button: 'Open Chess Tournament',
      }) });
      return true;
    } catch (e) {
      this.sentToday--;
      throw e;
    }
  }

  private roll() {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.sentToday = 0;
    }
  }
}

export async function emailSettings(db: Db, userId: string) {
  const [u] = await db.select({ on: users.emailNotifications, email: users.email }).from(users).where(eq(users.id, userId));
  return { on: !!u?.on, email: u?.email ?? null };
}

export async function setEmailSettings(db: Db, userId: string, on: boolean) {
  await db.update(users).set({ emailNotifications: on, updatedAt: new Date() }).where(eq(users.id, userId));
}

/** e.g. "7:30 PM (America/New_York)"; falls back to UTC for an unknown zone. */
export function formatWhen(iso: string, zone: string) {
  const fmt = (timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso));
  try {
    return `${fmt(zone)} (${zone.replace(/_/g, ' ')})`;
  } catch {
    return `${fmt('UTC')} (UTC)`;
  }
}
