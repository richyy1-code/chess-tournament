import { eq } from 'drizzle-orm';
import { schema, type Db } from '@ct/database';
import type { AppNotification } from '@ct/shared-types';

const { users } = schema;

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

/**
 * Which in-app notices are also emailed, and their subject lines. Left out on
 * purpose: "game started" (the 5-minute reminder covers it) and single game
 * results (the player was there), so a player gets about two emails a round
 * and the free daily quota goes further.
 */
const SUBJECTS: [RegExp, string][] = [
  [/^reg:/, "You're registered"],
  [/^game:.+:scheduled$/, 'Your next game is scheduled'],
  [/^game:.+:soon$/, 'Your game starts in a few minutes'],
  [/^t:.+:started$/, 'Your tournament has started'],
  [/^t:.+:cancelled$/, 'Tournament cancelled'],
  [/^t:.+:qualified$/, 'You qualified for the knockout'],
  [/^t:.+:league_over$/, 'The league is over'],
  [/^ko:.+:out$/, 'Knockout result'],
  [/^t:.+:champion$/, 'You won the tournament!'],
  [/^t:.+:completed$/, 'Tournament finished'],
  [/^fp:.+:upheld$/, 'Fair-play decision'],
  [/^appeal:.+:decided$/, 'Your appeal was decided'],
];

export function subjectFor(key: string | null | undefined): string | null {
  if (!key) return null;
  return SUBJECTS.find(([re]) => re.test(key))?.[1] ?? null;
}

/** Addresses that can't receive mail (test and dev sign-ins): skipped so they don't burn the quota. */
export function deliverable(email: string) {
  return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email) && !/\.(local|test|invalid|example)$|@example\.(com|org|net)$/i.test(email);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderEmail(opts: { username: string; subject: string; message: string; url: string | null; at: string | null; settingsUrl: string }) {
  const when = opts.at
    ? new Date(opts.at).toUTCString().replace(' GMT', ' UTC').replace(/:\d\d UTC$/, ' UTC')
    : null;
  const text = [
    `Hi ${opts.username},`,
    '',
    opts.message,
    when ? `When: ${when} (open the site to see it in your time zone)` : '',
    opts.url ? `Open: ${opts.url}` : '',
    '',
    `Don't want these emails? Turn them off under the bell icon on the site: ${opts.settingsUrl}`,
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f6f3ec;font-family:Georgia,serif;color:#1e1b17">
<div style="max-width:520px;margin:0 auto;padding:28px 20px">
<p style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#2f6b4f;margin:0 0 18px">Chess Tournament</p>
<div style="background:#fff;border:1px solid #e3ddd0;border-radius:12px;padding:22px">
<p style="margin:0 0 12px;font-size:15px">Hi ${esc(opts.username)},</p>
<p style="margin:0 0 14px;font-size:17px;line-height:1.45">${esc(opts.message)}</p>
${when ? `<p style="margin:0 0 14px;font-size:14px;color:#5b554b">When: ${esc(when)}<br><span style="font-size:12px">Open the site to see it in your time zone.</span></p>` : ''}
${opts.url ? `<a href="${esc(opts.url)}" style="display:inline-block;background:#2f6b4f;color:#fff;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold;font-size:14px;padding:10px 18px;border-radius:8px">Open</a>` : ''}
</div>
<p style="font-family:Arial,sans-serif;font-size:12px;color:#7a7368;margin:18px 4px 0">You get these because you play on Chess Tournament. To stop them, open the bell icon on the <a href="${esc(opts.settingsUrl)}" style="color:#7a7368">site</a> and turn off email.</p>
</div></body></html>`;
  return { subject: opts.subject, html, text };
}

/**
 * Emails a copy of the important in-app notices. Respects each player's
 * choice, skips test addresses, and stops for the day before Brevo's free
 * limit so the quota never runs out mid-tournament without notice in the logs.
 */
export class Mailer {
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
    this.siteUrl = opts.siteUrl.replace(/\/$/, '');
    this.dailyLimit = opts.dailyLimit ?? 280;
    this.now = opts.now ?? Date.now;
  }

  /** Returns true when an email went out. */
  async notify(userId: string, n: AppNotification, key: string | null | undefined): Promise<boolean> {
    const subject = subjectFor(key);
    if (!subject) return false;
    const [u] = await this.db.select({ email: users.email, username: users.username, on: users.emailNotifications })
      .from(users).where(eq(users.id, userId));
    if (!u?.on || !deliverable(u.email)) return false;
    const today = new Date(this.now()).toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.sentToday = 0;
    }
    if (this.sentToday >= this.dailyLimit) {
      if (this.sentToday === this.dailyLimit) console.warn(`Email limit of ${this.dailyLimit} reached for ${today} (UTC); the rest stay in-app.`);
      this.sentToday++;
      return false;
    }
    this.sentToday++;
    const mail = renderEmail({
      username: u.username, subject, message: n.message, at: n.at,
      url: n.link ? `${this.siteUrl}${n.link}` : this.siteUrl, settingsUrl: this.siteUrl,
    });
    await this.transport({ to: { email: u.email, name: u.username }, ...mail });
    return true;
  }
}

export async function emailSettings(db: Db, userId: string) {
  const [u] = await db.select({ on: users.emailNotifications, email: users.email }).from(users).where(eq(users.id, userId));
  return { on: !!u?.on, email: u?.email ?? null };
}

export async function setEmailSettings(db: Db, userId: string, on: boolean) {
  await db.update(users).set({ emailNotifications: on, updatedAt: new Date() }).where(eq(users.id, userId));
}
