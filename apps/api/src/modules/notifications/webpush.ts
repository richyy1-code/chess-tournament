import { and, eq, inArray } from 'drizzle-orm';
import webpush from 'web-push';
import { z } from 'zod';
import { schema, type Db } from '@ct/database';
import type { AppNotification } from '@ct/shared-types';

const { pushSubscriptions } = schema;

export const subscriptionSchema = z.object({
  endpoint: z.url().max(1000).refine((u) => u.startsWith('https://'), 'Push endpoints use https'),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
}).loose();

/** What the service worker receives and shows. */
export interface PushPayload {
  title: string;
  body: string;
  /** Path inside the site, e.g. /games/123. */
  link: string | null;
  tag: string;
}

/**
 * Web Push: sends a notification to every device a user turned it on for,
 * so it shows on their phone or computer even when the site is closed.
 * Devices whose subscription has expired are forgotten.
 */
export class WebPush {
  private db: Db;
  readonly publicKey: string;
  private send: (sub: webpush.PushSubscription, body: string) => Promise<unknown>;

  constructor(db: Db, keys: { publicKey: string; privateKey: string; subject: string }, send?: (sub: webpush.PushSubscription, body: string) => Promise<unknown>) {
    this.db = db;
    this.publicKey = keys.publicKey;
    const details = { subject: keys.subject, publicKey: keys.publicKey, privateKey: keys.privateKey };
    this.send = send ?? ((sub, body) => webpush.sendNotification(sub, body, { vapidDetails: details, TTL: 60 * 60, urgency: 'high' }));
  }

  async subscribe(userId: string, input: unknown) {
    const s = subscriptionSchema.parse(input);
    // The same browser may sign in as someone else later: the device follows its current user.
    await this.db.insert(pushSubscriptions).values({ userId, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh: s.keys.p256dh, auth: s.keys.auth } });
  }

  async unsubscribe(userId: string, endpoint: string) {
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  }

  async notify(userId: string, n: AppNotification) {
    const subs = await this.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    if (!subs.length) return;
    const body = JSON.stringify({ title: 'Chess Tournament', body: n.message, link: n.link, tag: n.id } satisfies PushPayload);
    const gone: string[] = [];
    await Promise.all(subs.map(async (s) => {
      try {
        await this.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body);
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(s.id);
        else console.error('push failed', code ?? e);
      }
    }));
    if (gone.length) await this.db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
  }
}
