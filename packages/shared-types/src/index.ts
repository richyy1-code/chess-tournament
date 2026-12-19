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

/** 'friendly' games are admin-created test games outside any tournament. */
export const GAME_KINDS = ['league', 'knockout', 'armageddon', 'friendly'] as const;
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

export interface GamePlayer {
  id: string;
  username: string;
}

/** Everything a client needs to draw a game. Times are epoch ms on the server's clock. */
export interface GameView {
  id: string;
  kind: GameKind;
  white: GamePlayer;
  black: GamePlayer;
  startingFen: string;
  fen: string;
  /** Moves so far in UCI, in order. */
  moves: string[];
  san: string[];
  status: GameStatus;
  result: GameResult;
  termination: GameTermination | null;
  clock: {
    whiteMs: number;
    blackMs: number;
    active: Color;
    /** When the active side's clock started, or null when stopped. */
    runningSince: number | null;
  };
  /** Set while a player is disconnected: who, and when they forfeit. */
  disconnected: { color: Color; deadline: number } | null;
  /** The side with a pending draw offer, if any. */
  drawOffer: Color | null;
  /** People watching who aren't playing. */
  watchers: number;
  serverNow: number;
}

export type Ack<T = object> = (res: ({ ok: true } & T) | { ok: false; error: string; message?: string }) => void;

/** Socket.IO event map, server → client. */
export interface ServerToClientEvents {
  'server:hello': (data: { time: string }) => void;
  'game:state': (view: GameView) => void;
}

/** Socket.IO event map, client → server. */
export interface ClientToServerEvents {
  'client:ping': (ack: (data: { time: string }) => void) => void;
  'game:join': (data: { gameId: string }, ack: Ack<{ view: GameView; color: Color | null }>) => void;
  'game:leave': (data: { gameId: string }) => void;
  /** `ply` is the number of moves already played; it makes resubmissions harmless. */
  'game:move': (data: { gameId: string; ply: number; uci: string }, ack: Ack<{ view: GameView }>) => void;
  'game:resign': (data: { gameId: string }, ack: Ack) => void;
  /** Offer a draw. If the opponent already offered one, this accepts it. */
  'game:draw:offer': (data: { gameId: string }, ack: Ack) => void;
  'game:draw:respond': (data: { gameId: string; accept: boolean }, ack: Ack) => void;
}
