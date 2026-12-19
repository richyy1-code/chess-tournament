import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { Db } from '@ct/database';
import { healthRouter, type HealthDeps } from './modules/health/health.routes.ts';
import { meRouter } from './modules/users/users.routes.ts';
import { adminRouter } from './modules/admin/admin.routes.ts';
import { ensureUser } from './modules/users/users.service.ts';
import { optionalUser, requireAdmin, requireUser, type AuthAdapter } from './middleware/auth.ts';
import { adminTournamentsRouter, playerTournamentsRouter, publicTournamentsRouter } from './modules/tournaments/tournaments.routes.ts';
import { errorHandler, notFound } from './middleware/errors.ts';

export interface AppDeps extends HealthDeps {
  corsOrigins: string[];
  db: Db;
  auth: AuthAdapter;
}

/** Build the Express app. Kept free of global state so tests can inject fakes. */
export function createApp(deps: AppDeps) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: deps.corsOrigins, credentials: true }));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', healthRouter(deps));

  app.use(deps.auth.middleware);
  const resolve = (authId: string) => ensureUser(deps.db, authId, () => deps.auth.profile(authId));
  const signedIn = requireUser(deps.auth, resolve);
  app.use('/api/me', signedIn, meRouter(deps.db));
  app.use('/api/tournaments', playerTournamentsRouter(deps.db, signedIn), publicTournamentsRouter(deps.db, optionalUser(deps.auth, resolve)));
  app.use('/api/admin/tournaments', signedIn, requireAdmin, adminTournamentsRouter(deps.db));
  app.use('/api/admin', signedIn, requireAdmin, adminRouter());

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
