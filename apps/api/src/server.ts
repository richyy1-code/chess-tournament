import { createServer } from 'node:http';
import { Redis } from 'ioredis';
import { createDb, pingDb } from '@ct/database';
import { createApp } from './app.ts';
import { corsOrigins, loadEnv } from './env.ts';
import { createSocketServer } from './sockets/index.ts';
import { disabledAuth } from './middleware/auth.ts';
import { clerkAuth } from './middleware/clerk.ts';
import { devAuth } from './middleware/dev-auth.ts';

const env = loadEnv();
const { db, pool } = createDb(env.DATABASE_URL);
const redis = env.REDIS_URL ? new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 }) : null;
redis?.on('error', () => {}); // surfaced through /api/health instead of crashing

const origins = corsOrigins(env);
const auth = env.DEV_AUTH ? devAuth() : env.CLERK_SECRET_KEY ? clerkAuth() : disabledAuth;
if (env.DEV_AUTH) console.warn('DEV_AUTH is on: anyone can sign in as anyone. Development only.');
else if (!env.CLERK_SECRET_KEY) console.warn('CLERK_SECRET_KEY not set: sign-in is disabled.');
const app = createApp({
  corsOrigins: origins,
  db,
  auth,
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
const io = createSocketServer(http, origins);

http.listen(env.PORT, () => console.log(`api listening on :${env.PORT}`));

async function shutdown(signal: string) {
  console.log(`${signal}: shutting down`);
  io.close();
  http.close();
  await Promise.allSettled([pool.end(), redis?.quit()]);
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
