import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { Db } from '@ct/database';
import { healthRouter, type HealthDeps } from './modules/health/health.routes.ts';
import { meRouter } from './modules/users/users.routes.ts';
import { adminRouter } from './modules/admin/admin.routes.ts';
import { ensureUser } from './modules/users/users.service.ts';
import { requireAdmin, requireUser, type AuthAdapter } from './middleware/auth.ts';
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
  const signedIn = requireUser(deps.auth, (authId) => ensureUser(deps.db, authId, () => deps.auth.profile(authId)));
  app.use('/api/me', signedIn, meRouter(deps.db));
  app.use('/api/admin', signedIn, requireAdmin, adminRouter());

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
