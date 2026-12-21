import type { WebPush } from './modules/notifications/webpush.ts';
import { apiLimits, type LimitOptions } from './lib/limits.ts';
import { adminFairPlayRouter, myFairPlayRouter } from './modules/fairplay/fairplay.routes.ts';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { Db } from '@ct/database';
import { healthRouter, type HealthDeps } from './modules/health/health.routes.ts';
import { meRouter } from './modules/users/users.routes.ts';
import { adminRouter } from './modules/admin/admin.routes.ts';
import { ensureUser } from './modules/users/users.service.ts';
import { headToHead, playerStats } from './modules/players/players.service.ts';
import { listNotifications, markRead } from './modules/notifications/notifier.ts';
import { emailSettings, setEmailSettings, type Announcer } from './modules/notifications/email.ts';
import { audit } from './modules/audit/audit.ts';
import { z } from 'zod';
import { DomainError } from './lib/errors.ts';
import { optionalUser, requireAdmin, requireUser, type AuthAdapter } from './middleware/auth.ts';
import { adminTournamentsRouter, playerTournamentsRouter, publicTournamentsRouter } from './modules/tournaments/tournaments.routes.ts';
import { errorHandler, notFound } from './middleware/errors.ts';
import { adminGamesRouter, devGamesRouter, gamesRouter, liveGamesRoute, myGamesRoute } from './modules/games/games.routes.ts';
import type { GameHub } from './modules/games/hub.ts';
import type { GameReviewer } from './modules/review/reviewer.ts';
import type { GameChat } from './modules/chat/chat.service.ts';
import { reviewRouter } from './modules/review/review.routes.ts';

export interface AppDeps extends HealthDeps {
  corsOrigins: string[];
  db: Db;
  auth: AuthAdapter;
  /** Optional so tests that don't play games can skip it. */
  hub?: GameHub;
  /** Engine reviews of finished games (optional in tests). */
  reviewer?: GameReviewer;
  chat?: GameChat;
  /** Emails promoted to admin on sign-in (ADMIN_EMAILS). */
  admins?: string[];
  /** Called after an admin decision changes a tournament (e.g. a disqualification) so the runner reacts at once. */
  onTournamentChange?: () => void;
  /** Development only (with DEV_AUTH): lets browser tests start a friendly game. */
  devTools?: boolean;
  /** Web Push (when VAPID keys are set). */
  push?: WebPush;
  /** Admin email announcements (Brevo configured). */
  announcer?: Announcer;
  /** Per-IP request limits (server.ts turns them on; tests that need them pass their own). */
  limits?: LimitOptions;
}

/** Build the Express app. Kept free of global state so tests can inject fakes. */
export function createApp(deps: AppDeps) {
  const resolveUser = (authId: string) => ensureUser(deps.db, authId, () => deps.auth.profile(authId), { admins: deps.admins });
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: deps.corsOrigins, credentials: true }));
  app.use(express.json({ limit: '32kb' }));

  // Health stays unlimited for the uptime pinger; everything else is rate limited.
  app.use('/api/health', healthRouter(deps));
  if (deps.limits) app.use('/api', ...apiLimits(deps.limits));

  app.use(deps.auth.middleware);
  const resolve = resolveUser;
  const signedIn = requireUser(deps.auth, resolve);
  const maybeUser = optionalUser(deps.auth, resolve);
  app.use('/api/me/games', signedIn, myGamesRoute(deps.db));
  app.use('/api/me/fair-play', signedIn, myFairPlayRouter(deps.db));
  app.get('/api/me/notifications', signedIn, async (req, res) => {
    res.json(await listNotifications(deps.db, req.user!.id));
  });
  // Push notifications to this device. The key is public; subscribing needs sign-in.
  app.get('/api/push/key', (_req, res) => {
    res.json({ publicKey: deps.push?.publicKey ?? null });
  });
  app.post('/api/me/push', signedIn, async (req, res, next) => {
    if (!deps.push) return next(new DomainError(503, 'push_unavailable', 'Device notifications are not set up on the server'));
    try {
      await deps.push.subscribe(req.user!.id, req.body);
      res.status(204).end();
    } catch (e) {
      next(e instanceof z.ZodError ? new DomainError(400, 'invalid', 'Invalid subscription') : e);
    }
  });
  app.delete('/api/me/push', signedIn, async (req, res, next) => {
    const body = z.object({ endpoint: z.string().max(1000) }).safeParse(req.body ?? {});
    if (!body.success) return next(new DomainError(400, 'invalid', 'Invalid request'));
    await deps.push?.unsubscribe(req.user!.id, body.data.endpoint);
    res.status(204).end();
  });
  // Email notifications: whether the server sends them, and the player's own on/off choice.
  app.get('/api/me/email', signedIn, async (req, res) => {
    res.json({ available: !!deps.announcer, ...(await emailSettings(deps.db, req.user!.id)) });
  });
  app.put('/api/me/email', signedIn, async (req, res, next) => {
    const body = z.object({ on: z.boolean() }).safeParse(req.body ?? {});
    if (!body.success) return next(new DomainError(400, 'invalid', 'Invalid request'));
    await setEmailSettings(deps.db, req.user!.id, body.data.on);
    res.json({ available: !!deps.announcer, ...(await emailSettings(deps.db, req.user!.id)) });
  });
  app.post('/api/me/notifications/read', signedIn, async (req, res, next) => {
    const ids = z.object({ ids: z.array(z.uuid()).max(100).optional() }).safeParse(req.body ?? {});
    if (!ids.success) return next(new DomainError(400, 'invalid', 'Invalid request'));
    await markRead(deps.db, req.user!.id, ids.data.ids);
    res.status(204).end();
  });
  app.use('/api/me', signedIn, meRouter(deps.db));
  app.get('/api/players/:username/h2h', signedIn, async (req, res, next) => {
    try {
      res.json(await headToHead(deps.db, req.user!.id, String(req.params.username).slice(0, 40)));
    } catch (e) {
      next(e);
    }
  });
  app.get('/api/players/:username', async (req, res, next) => {
    try {
      res.json(await playerStats(deps.db, String(req.params.username).slice(0, 40)));
    } catch (e) {
      next(e);
    }
  });
  if (deps.hub) {
    app.use('/api/games', maybeUser, liveGamesRoute(deps.db), ...(deps.reviewer ? [reviewRouter(deps.reviewer)] : []), gamesRouter(deps.hub, deps.chat));
    app.use('/api/admin/games', signedIn, requireAdmin, adminGamesRouter(deps.db, deps.onTournamentChange));
    if (deps.devTools) app.use('/api/dev/games', signedIn, devGamesRouter(deps.db, deps.hub));
  }
  app.use('/api/tournaments', playerTournamentsRouter(deps.db, signedIn), publicTournamentsRouter(deps.db, maybeUser));
  app.use('/api/admin/tournaments', signedIn, requireAdmin, adminTournamentsRouter(deps.db, deps.onTournamentChange));
  app.use('/api/admin/fair-play', signedIn, requireAdmin, adminFairPlayRouter(deps.db, deps.hub, deps.onTournamentChange));
  // Email announcements: an admin writes them and presses send. Nothing is emailed automatically.
  app.get('/api/admin/announcements', signedIn, requireAdmin, async (_req, res) => {
    if (!deps.announcer) return res.json({ available: false, recipients: 0, remainingToday: 0 });
    res.json({ available: true, recipients: (await deps.announcer.recipients()).length, remainingToday: deps.announcer.remainingToday() });
  });
  app.post('/api/admin/announcements', signedIn, requireAdmin, async (req, res, next) => {
    if (!deps.announcer) return next(new DomainError(503, 'email_unavailable', 'Email is not set up on the server (BREVO_API_KEY and EMAIL_FROM)'));
    const body = z.object({ subject: z.string().trim().min(3).max(120), message: z.string().trim().min(10).max(5000), test: z.boolean().optional() }).safeParse(req.body ?? {});
    if (!body.success) return next(new DomainError(400, 'invalid', 'Write a subject (3+ characters) and a message (10+ characters)'));
    try {
      const { subject, message, test } = body.data;
      const result = await deps.announcer.send({ subject, message, onlyUserId: test ? req.user!.id : undefined });
      if (!test) await audit(deps.db, req.user!.id, 'announcement.email', subject, { ...result });
      res.json(result);
    } catch (e) {
      next(e);
    }
  });
  app.use('/api/admin', signedIn, requireAdmin, adminRouter());

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
