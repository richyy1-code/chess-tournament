import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { healthRouter, type HealthDeps } from './modules/health/health.routes.ts';
import { errorHandler, notFound } from './middleware/errors.ts';

export interface AppDeps extends HealthDeps {
  corsOrigins: string[];
}

/** Build the Express app. Kept free of I/O so tests can inject fakes. */
export function createApp(deps: AppDeps) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: deps.corsOrigins, credentials: true }));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', healthRouter(deps));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
