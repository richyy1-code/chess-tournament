import { createServer } from 'node:http';
import { Redis } from 'ioredis';
import { createDb, pingDb } from '@ct/database';
import { createApp } from './app.ts';
import { corsOrigins, loadEnv } from './env.ts';
import { createSocketServer, roomFor, type IO } from './sockets/index.ts';
import { GameHub } from './modules/games/hub.ts';
import { TournamentRunner } from './modules/runner/runner.ts';
import { relayoutOpenTournaments } from './modules/tournaments/tournaments.service.ts';
import { FairPlayAnalyzer } from './modules/fairplay/analyzer.ts';
import { GameReviewer } from './modules/review/reviewer.ts';
import { GameChat } from './modules/chat/chat.service.ts';
import { Notifier } from './modules/notifications/notifier.ts';
import { WebPush } from './modules/notifications/webpush.ts';
import { Announcer, brevoTransport } from './modules/notifications/email.ts';
import { StockfishEngine } from './modules/fairplay/engine.ts';
import { ensureUser, parseAdminEmails } from './modules/users/users.service.ts';
import { disabledAuth } from './middleware/auth.ts';
import { clerkAuth } from './middleware/clerk.ts';
import { devAuth } from './middleware/dev-auth.ts';

const env = loadEnv();
const admins = parseAdminEmails(env.ADMIN_EMAILS);
const { db, pool } = createDb(env.DATABASE_URL);
const redis = env.REDIS_URL ? new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 }) : null;
redis?.on('error', () => {}); // surfaced through /api/health instead of crashing

const origins = corsOrigins(env);
const auth = env.DEV_AUTH ? devAuth() : env.CLERK_SECRET_KEY ? clerkAuth() : disabledAuth;
if (env.DEV_AUTH) console.warn('DEV_AUTH is on: anyone can sign in as anyone. Development only.');
else if (!env.CLERK_SECRET_KEY) console.warn('CLERK_SECRET_KEY not set: sign-in is disabled.');
let io: IO | null = null;
let runner: TournamentRunner | null = null;
// Stockfish reviews finished tournament games for fair play (FAIR_PLAY_DEPTH=0 turns it off).
const analyzer = env.FAIR_PLAY_DEPTH > 0 ? new FairPlayAnalyzer(db, { engine: () => new StockfishEngine(), depth: env.FAIR_PLAY_DEPTH }) : null;
const hub = new GameHub(db, {
  publish: (view) => io?.to(roomFor(view.id)).emit('game:state', view),
  finished: (view) => {
    void runner?.tick().catch((e) => console.error('runner tick failed', e));
    if (view.kind !== 'friendly') void analyzer?.enqueue(view.id).catch(() => undefined);
    // Results go out after the runner has had a moment to advance the tournament.
    setTimeout(() => void notifier.scan().catch(() => undefined), 2000);
  },
});
// In-app notifications, pushed live to the player's sockets.
// Notifications go to the open site (socket) and, with VAPID keys, to every device the player enabled.
const push = env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
  ? new WebPush(db, { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT })
  : undefined;
if (!push) console.warn('VAPID keys not set: notifications stay in the site, not on devices.');
// Admin announcements by email through Brevo, when its key and a verified sender are set.
const announcer = env.BREVO_API_KEY && env.EMAIL_FROM
  ? new Announcer(db, brevoTransport({ apiKey: env.BREVO_API_KEY, from: env.EMAIL_FROM, fromName: env.EMAIL_FROM_NAME }), { siteUrl: env.SITE_URL, dailyLimit: env.EMAIL_DAILY_LIMIT })
  : undefined;
if (!announcer) console.warn('BREVO_API_KEY or EMAIL_FROM not set: email announcements are off.');
const notifier = new Notifier(db, {
  push: (userId, n, key) => {
    io?.to(`user:${userId}`).emit('notify', n);
    void push?.notify(userId, n).catch((e) => console.error('push failed', e));
    // The only automatic email: a tournament the player is in starts within the hour.
    if (announcer && key && /^t:.+:soon$/.test(key)) {
      void announcer.tournamentReminder(userId, n, key.split(':')[1]).catch((e) => console.error('reminder email failed', e));
    }
    // And a welcome to new players, with how to turn on notifications.
    if (announcer && key === 'welcome') void announcer.welcome(userId).catch((e) => console.error('welcome email failed', e));
  },
});
runner = new TournamentRunner(db, hub);
// Engine reviews that players ask for after a game (REVIEW_DEPTH=0 turns them off).
const chat = new GameChat(db);
const reviewer = env.REVIEW_DEPTH > 0 ? new GameReviewer(db, { engine: () => new StockfishEngine(), depth: env.REVIEW_DEPTH }) : undefined;

const app = createApp({
  devTools: env.DEV_AUTH,
  push,
  announcer,
  // Browser tests make many requests from one address, so dev mode is looser.
  limits: env.DEV_AUTH ? { perMinute: 3000, writesPerMinute: 1000 } : {},
  reviewer,
  chat,
  admins,
  onTournamentChange: () => void runner?.tick().catch((e) => console.error('runner tick failed', e)),
  corsOrigins: origins,
  db,
  auth,
  hub,
  checkDatabase: () => pingDb(db),
  checkRedis: redis
    ? async () => {
        try {
          if (redis.status === 'wait') await redis.connect();
          return (await redis.ping()) === 'PONG';
        } catch {
          return false;
        }
      }
    : undefined,
});

const http = createServer(app);
io = createSocketServer(http, {
  chat,
  corsOrigins: origins,
  auth,
  resolve: (authId) => ensureUser(db, authId, () => auth.profile(authId), { admins }),
  hub,
  // The load test opens hundreds of sockets from one machine.
  limits: env.DEV_AUTH ? { perIp: 100_000 } : undefined,
});

// Tournaments still taking registrations follow the current gaps between rounds and games.
const retimed = await relayoutOpenTournaments(db).catch((e) => (console.error('relayout failed', e), 0));
if (retimed) console.log(`re-timed ${retimed} session(s) of tournaments still open for registration`);
const recovered = await hub.recover();
if (recovered) console.log(`recovered ${recovered} in-progress game(s)`);
runner.startLoop();
notifier.startLoop();
analyzer?.startLoop();
void reviewer?.resume().catch((e) => console.error('review resume failed', e));
void runner.tick();
http.listen(env.PORT, () => console.log(`api listening on :${env.PORT}`));

async function shutdown(signal: string) {
  console.log(`${signal}: shutting down`);
  runner?.stop();
  analyzer?.stop();
  notifier.stop();
  reviewer?.stop();
  hub.close();
  io?.close();
  http.close();
  await Promise.allSettled([pool.end(), redis?.quit()]);
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
