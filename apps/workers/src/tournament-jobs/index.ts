import type { Job } from 'bullmq';

/** Tournament jobs (pairings, standings, progression) land in milestone 5. */
export async function processTournamentJob(job: Job): Promise<unknown> {
  switch (job.name) {
    case 'heartbeat':
      return { ok: true, at: new Date().toISOString() };
    default:
      throw new Error(`Unknown tournament job: ${job.name}`);
  }
}
