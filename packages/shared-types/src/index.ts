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
  /** Gap between games of the same round (knockout games 1 to 3 and Armageddon). */
  gameGapMinutes: 1,
  /** Gap between one round and the next (league rounds, knockout rounds), counted from when the last game ends. */
  roundGapMinutes: 1,
  /** The one long break: between the end of the league and the knockout. */
  knockoutBreakMinutes: 10,
  minParticipants: 4,
  knockoutGamesPerMatch: 3,
} as const;

/**
 * How long a disconnected player has to come back before forfeiting:
 * 2 minutes in games of 5 minutes or more per side, 1 minute in faster ones.
 */
export function reconnectSecondsFor(tc: Pick<TimeControl, 'white'>) {
  return tc.white >= 300 ? 120 : 60;
}

/** "15+0", "3+2": minutes per side + increment seconds. */
export function formatTimeControl(tc: TimeControl) {
  const m = tc.white / 60;
  return `${Number.isInteger(m) ? m : m.toFixed(1)}+${tc.increment}`;
}

/**
 * Session length for a time control: both clocks used up, with 40 moves of
 * increment each, rounded up to 5 minutes. 15+0 gives the spec's 30 minutes.
 */
export function sessionMinutesFor(tc: TimeControl) {
  const seconds = tc.white + tc.black + 80 * tc.increment;
  return Math.max(10, Math.ceil(seconds / 60 / 5) * 5);
}

/** Armageddon clocks: 5+0 vs 4+0 per the spec, shortened for faster events. */
export function armageddonFor(tc: TimeControl): TimeControl {
  if (tc.white >= RULES.armageddon.white) return RULES.armageddon;
  return { white: tc.white, black: Math.round(tc.white * 0.8), increment: 0 };
}

/** Minutes held after each knockout round for a possible Armageddon game. */
export function armageddonReserveFor(tc: TimeControl) {
  const a = armageddonFor(tc);
  return Math.ceil(((a.white + a.black) / 60 + 6) / 5) * 5;
}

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
  'game:chat': (msg: ChatMessage) => void;
  /** A new notification for the signed-in user. */
  notify: (n: AppNotification) => void;
}

/** Who wrote a chat message, relative to the game. */
export type ChatRole = 'white' | 'black' | 'spectator' | 'admin';

export interface ChatMessage {
  id: string;
  gameId: string;
  userId: string;
  username: string;
  role: ChatRole;
  text: string;
  at: string;
}

export const CHAT_MAX_LENGTH = 300;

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
  /** Post a chat message in a game you've joined. Signed in only. */
  'game:chat': (data: { gameId: string; text: string }, ack: Ack<{ message: ChatMessage }>) => void;
}

// ---------- game review ----------

export type MoveKind = 'book' | 'brilliant' | 'great' | 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'miss' | 'blunder';

export interface ReviewedMove {
  ply: number;
  side: Color;
  uci: string;
  san: string;
  best: string;
  bestSan: string | null;
  /** Centipawns from White's point of view, before and after the move. */
  before: number;
  after: number;
  /** Drop in the mover's winning chances, percentage points. */
  drop: number;
  kind: MoveKind;
}

export interface SideReview {
  accuracy: number;
  inaccuracies: number;
  mistakes: number;
  blunders: number;
  counts: Record<MoveKind, number>;
}

/** GET /api/games/:id/review */
export interface GameReview {
  status: 'none' | 'pending' | 'ready' | 'failed';
  /** Positions analysed and the total, while pending. */
  progress: number;
  total: number;
  depth: number | null;
  moves: ReviewedMove[] | null;
  sides: Record<Color, SideReview> | null;
  /** The opening the game followed, from the book (deepest named position reached). */
  opening?: { eco: string; name: string } | null;
  /** The signed-in user's notes, by ply (0 = the whole game). */
  notes: Record<number, string>;
}

// ---------- player stats ----------

export interface WDL {
  wins: number;
  draws: number;
  losses: number;
}

/** GET /api/players/:username */
export interface PlayerStats {
  username: string;
  bio: string | null;
  joinedAt: string;
  games: number;
  /** Points scored as a share of games, 0–100. */
  score: number;
  total: WDL;
  asWhite: WDL;
  asBlack: WDL;
  winStreak: number;
  tournaments: {
    id: string;
    name: string;
    status: TournamentStatus;
    startsAt: string;
    disqualified: boolean;
    leagueRank: number | null;
    points: number | null;
    qualified: boolean;
    champion: boolean;
  }[];
  recent: {
    id: string;
    kind: GameKind;
    result: GameResult;
    termination: GameTermination | null;
    endedAt: string | null;
    color: Color;
    opponent: string;
    tournamentId: string | null;
    tournamentName: string | null;
  }[];
}

/** GET /api/players/:username/h2h — the signed-in player's record against this player. */
export interface HeadToHead {
  /** From the signed-in player's side. */
  total: WDL;
  games: PlayerStats['recent'];
}

// ---------- notifications ----------

export interface AppNotification {
  id: string;
  message: string;
  /** Path in the web app. */
  link: string | null;
  /** When the thing happens (a game's start), to show in the reader's zone. */
  at: string | null;
  read: boolean;
  createdAt: string;
}
