/** Queue names shared by the API (producer) and workers (consumers). */
export const QUEUES = {
  tournament: 'tournament-jobs',
  scheduling: 'scheduling',
  analysis: 'stockfish-analysis',
  notifications: 'notifications',
} as const;
