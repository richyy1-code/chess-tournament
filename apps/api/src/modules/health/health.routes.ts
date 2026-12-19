import { Router } from 'express';
import type { HealthResponse } from '@ct/shared-types';
import { version } from '../../version.ts';

export interface HealthDeps {
  checkDatabase(): Promise<boolean>;
  /** Undefined when Redis is not configured. */
  checkRedis?: () => Promise<boolean>;
}

export function healthRouter(deps: HealthDeps): Router {
  const r = Router();
  r.get('/', async (_req, res) => {
    const [database, redis] = await Promise.all([
      deps.checkDatabase(),
      deps.checkRedis ? deps.checkRedis() : Promise.resolve(null),
    ]);
    const body: HealthResponse = {
      status: database && redis !== false ? 'ok' : 'degraded',
      version,
      time: new Date().toISOString(),
      services: {
        database: database ? 'up' : 'down',
        redis: redis === null ? 'not_configured' : redis ? 'up' : 'down',
      },
    };
    res.status(body.status === 'ok' ? 200 : 503).json(body);
  });
  return r;
}
