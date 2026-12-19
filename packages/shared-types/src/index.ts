/**
 * Types shared by the web app, the API and the workers.
 * Keep this package free of runtime dependencies.
 */

export const ROLES = ['player', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const TOURNAMENT_STATUSES = [
  'draft',
  'registration_open',
  'registration_closed',
  'league',
  'knockout',
  'completed',
  'suspended',
  'cancelled',
] as const;
export type TournamentStatus = (typeof TOURNAMENT_STATUSES)[number];

export const REGISTRATION_STATUSES = ['registered', 'withdrawn', 'disqualified'] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

export const ROUND_TYPES = ['league', 'knockout'] as const;
export type RoundType = (typeof ROUND_TYPES)[number];

export const PAIRING_STATUSES = ['scheduled', 'in_progress', 'completed', 'bye'] as const;
export type PairingStatus = (typeof PAIRING_STATUSES)[number];

export const GAME_STATUSES = ['scheduled', 'in_progress', 'completed', 'aborted'] as const;
export type GameStatus = (typeof GAME_STATUSES)[number];

/** PGN-style result. '*' while the game is unfinished. */
export const GAME_RESULTS = ['1-0', '0-1', '1/2-1/2', '*'] as const;
export type GameResult = (typeof GAME_RESULTS)[number];

export const GAME_TERMINATIONS = [
  'checkmate',
  'resignation',
  'timeout',
  'stalemate',
  'draw_agreement',
  'repetition',
  'insufficient_material',
  'fifty_move',
  'abandoned',
  'admin_decision',
] as const;
export type GameTermination = (typeof GAME_TERMINATIONS)[number];

export const GAME_KINDS = ['league', 'knockout', 'armageddon'] as const;
export type GameKind = (typeof GAME_KINDS)[number];

export type Color = 'white' | 'black';

export interface TimeControl {
  /** Initial time per side, seconds. */
  white: number;
  black: number;
  /** Increment per move, seconds. */
  increment: number;
}

/** Fixed rules from spec v1.0. */
export const RULES = {
  standard: { white: 900, black: 900, increment: 0 } satisfies TimeControl,
  armageddon: { white: 300, black: 240, increment: 0 } satisfies TimeControl,
  sessionMinutes: 30,
  bufferMinutes: 10,
  reconnectSeconds: 60,
  minParticipants: 4,
  knockoutGamesPerMatch: 3,
} as const;

export interface HealthResponse {
  status: 'ok' | 'degraded';
  version: string;
  time: string;
  services: { database: 'up' | 'down'; redis: 'up' | 'down' | 'not_configured' };
}

/** Socket.IO event map, server → client. */
export interface ServerToClientEvents {
  'server:hello': (data: { time: string }) => void;
}

/** Socket.IO event map, client → server. */
export interface ClientToServerEvents {
  'client:ping': (ack: (data: { time: string }) => void) => void;
}
