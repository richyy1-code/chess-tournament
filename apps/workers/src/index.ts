import { Queue, Worker } from 'bullmq';
import { QUEUES } from './queues.ts';
import { processTournamentJob } from './tournament-jobs/index.ts';

const url = process.env.REDIS_URL;
if (!url) {
  console.error('REDIS_URL is not set; workers need Redis.');
  process.exit(1);
}
const connection = { url, maxRetriesPerRequest: null };

const worker = new Worker(QUEUES.tournament, processTournamentJob, { connection });
worker.on('ready', () => console.log(`worker ready on ${QUEUES.tournament}`));
worker.on('failed', (job, err) => console.error(`job ${job?.id} failed:`, err.message));

// A repeating heartbeat proves the queue round-trip works in each environment.
const queue = new Queue(QUEUES.tournament, { connection });
await queue.upsertJobScheduler('heartbeat', { every: 60_000 }, { name: 'heartbeat' });

async function shutdown() {
  await Promise.allSettled([worker.close(), queue.close()]);
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
