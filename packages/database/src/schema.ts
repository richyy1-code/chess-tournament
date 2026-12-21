/**
 * Database schema (spec v1.0 §7). Game records are the source of truth;
 * standings are a cache derived from verified results.
 */
import { sql } from 'drizzle-orm';
import {
  pgTable, pgEnum, uuid, text, integer, bigint, boolean, timestamp, jsonb,
  numeric, primaryKey, unique, index, check,
} from 'drizzle-orm/pg-core';
import {
  ROLES, TOURNAMENT_STATUSES, REGISTRATION_STATUSES, ROUND_TYPES, PAIRING_STATUSES,
  GAME_STATUSES, GAME_RESULTS, GAME_TERMINATIONS, GAME_KINDS, type TimeControl,
} from '@ct/shared-types';

export const userRole = pgEnum('user_role', ROLES);
export const tournamentStatus = pgEnum('tournament_status', TOURNAMENT_STATUSES);
export const registrationStatus = pgEnum('registration_status', REGISTRATION_STATUSES);
export const roundType = pgEnum('round_type', ROUND_TYPES);
export const pairingStatus = pgEnum('pairing_status', PAIRING_STATUSES);
export const gameStatus = pgEnum('game_status', GAME_STATUSES);
export const gameResult = pgEnum('game_result', GAME_RESULTS);
export const gameTermination = pgEnum('game_termination', GAME_TERMINATIONS);
export const gameKind = pgEnum('game_kind', GAME_KINDS);
export const color = pgEnum('color', ['white', 'black']);
export const reservationStatus = pgEnum('reservation_status', ['confirmed', 'provisional', 'released']);
export const riskLevel = pgEnum('risk_level', ['low', 'medium', 'high']);
export const reportStatus = pgEnum('report_status', ['open', 'reviewing', 'dismissed', 'upheld']);

const id = () => uuid('id').primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts('created_at').notNull().defaultNow();

export const users = pgTable('users', {
  id: id(),
  /** Clerk user id, set when auth lands in milestone 2. */
  authId: text('auth_id').unique(),
  email: text('email').notNull().unique(),
  username: text('username').notNull().unique(),
  role: userRole('role').notNull().default('player'),
  /** Email the player about their games and tournaments (they can turn it off). */
  emailNotifications: boolean('email_notifications').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const playerProfiles = pgTable('player_profiles', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  bio: text('bio'),
  avatarUrl: text('avatar_url'),
  /** IANA zone for display only; official times are UTC. */
  timeZone: text('time_zone').notNull().default('UTC'),
});

export interface TournamentSettings {
  timeControl: TimeControl;
  /** Armageddon clocks (older tournaments don't store it: 5+0 vs 4+0). */
  armageddon?: TimeControl;
  sessionMinutes: number;
  bufferMinutes: number;
  /** Extra minutes reserved after each knockout round for Armageddon. */
  tiebreakReserveMinutes: number;
  /** Pause between the league and the knockout. */
  breakBeforeKnockoutMinutes: number;
  /** Gap between rounds, from when the last game of the round ends (default 10). */
  roundGapMinutes?: number;
  /** Gap between games of the same knockout match (default 1). */
  gameGapMinutes?: number;
}

export const tournaments = pgTable('tournaments', {
  id: id(),
  name: text('name').notNull(),
  description: text('description'),
  status: tournamentStatus('status').notNull().default('draft'),
  settings: jsonb('settings').$type<TournamentSettings>().notNull(),
  maxParticipants: integer('max_participants').notNull(),
  /** Admin override; null means use the default for the locked count. */
  leagueRounds: integer('league_rounds'),
  registrationClosesAt: ts('registration_closes_at').notNull(),
  startsAt: ts('starts_at').notNull(),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  check('max_participants_min', sql`${t.maxParticipants} >= 4`),
  index('tournaments_status_idx').on(t.status),
]);

export const registrations = pgTable('registrations', {
  id: id(),
  tournamentId: uuid('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  playerId: uuid('player_id').notNull().references(() => users.id),
  status: registrationStatus('status').notNull().default('registered'),
  registeredAt: createdAt(),
}, (t) => [unique('registrations_once').on(t.tournamentId, t.playerId)]);

export const tournamentRounds = pgTable('tournament_rounds', {
  id: id(),
  tournamentId: uuid('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  type: roundType('type').notNull(),
  roundNumber: integer('round_number').notNull(),
  pairingsPublishedAt: ts('pairings_published_at'),
  completedAt: ts('completed_at'),
}, (t) => [unique('rounds_once').on(t.tournamentId, t.type, t.roundNumber)]);

/** A fixed, reserved time slot (30 minutes for a standard game). */
export const sessions = pgTable('sessions', {
  id: id(),
  tournamentId: uuid('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  roundId: uuid('round_id').references(() => tournamentRounds.id, { onDelete: 'cascade' }),
  /** Game slot within the round: 1 for league, 1 to 3 for knockout, 4 for Armageddon reserve. */
  slot: integer('slot').notNull().default(1),
  startsAt: ts('starts_at').notNull(),
  endsAt: ts('ends_at').notNull(),
}, (t) => [
  check('session_order', sql`${t.endsAt} > ${t.startsAt}`),
  index('sessions_time_idx').on(t.startsAt, t.endsAt),
]);

export const pairings = pgTable('pairings', {
  id: id(),
  roundId: uuid('round_id').notNull().references(() => tournamentRounds.id, { onDelete: 'cascade' }),
  boardNumber: integer('board_number').notNull(),
  /** In knockout, "white" is player A (White in game 1). */
  whitePlayerId: uuid('white_player_id').notNull().references(() => users.id),
  /** Null for a bye. */
  blackPlayerId: uuid('black_player_id').references(() => users.id),
  status: pairingStatus('status').notNull().default('scheduled'),
  winnerId: uuid('winner_id').references(() => users.id),
}, (t) => [unique('pairings_board').on(t.roundId, t.boardNumber)]);

export const games = pgTable('games', {
  id: id(),
  /** Null for friendly (non-tournament) games. */
  pairingId: uuid('pairing_id').references(() => pairings.id, { onDelete: 'cascade' }),
  sessionId: uuid('session_id').references(() => sessions.id),
  gameNumber: integer('game_number').notNull().default(1),
  kind: gameKind('kind').notNull(),
  timeControl: jsonb('time_control').$type<TimeControl>().notNull(),
  whitePlayerId: uuid('white_player_id').notNull().references(() => users.id),
  blackPlayerId: uuid('black_player_id').notNull().references(() => users.id),
  status: gameStatus('status').notNull().default('scheduled'),
  result: gameResult('result').notNull().default('*'),
  termination: gameTermination('termination'),
  startingFen: text('starting_fen').notNull().default('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'),
  finalFen: text('final_fen'),
  pgn: text('pgn'),
  // Authoritative clock (§5): remaining time, side to move, last transition.
  whiteMs: integer('white_ms').notNull(),
  blackMs: integer('black_ms').notNull(),
  activeColor: color('active_color').notNull().default('white'),
  lastTransitionAt: ts('last_transition_at'),
  scheduledStart: ts('scheduled_start'),
  startedAt: ts('started_at'),
  endedAt: ts('ended_at'),
}, (t) => [
  unique('games_number').on(t.pairingId, t.gameNumber),
  index('games_status_idx').on(t.status),
]);

export const moves = pgTable('moves', {
  gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
  /** Half-move number from 1. The primary key rejects duplicate submissions. */
  ply: integer('ply').notNull(),
  uci: text('uci').notNull(),
  san: text('san').notNull(),
  fenAfter: text('fen_after').notNull(),
  whiteMs: integer('white_ms').notNull(),
  blackMs: integer('black_ms').notNull(),
  playedAt: ts('played_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.gameId, t.ply] })]);

export const standings = pgTable('standings', {
  tournamentId: uuid('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  playerId: uuid('player_id').notNull().references(() => users.id),
  points: numeric('points', { precision: 5, scale: 1, mode: 'number' }).notNull().default(0),
  gamesPlayed: integer('games_played').notNull().default(0),
  hadBye: boolean('had_bye').notNull().default(false),
  tiebreaks: jsonb('tiebreaks').$type<Record<string, number>>().notNull().default({}),
  rank: integer('rank'),
  qualified: boolean('qualified').notNull().default(false),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.tournamentId, t.playerId] })]);

/** Times a player is not available (optional; used by the scheduler). */
export const availability = pgTable('availability', {
  id: id(),
  playerId: uuid('player_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  startTime: ts('start_time').notNull(),
  endTime: ts('end_time').notNull(),
}, (t) => [check('availability_order', sql`${t.endTime} > ${t.startTime}`)]);

/** A player's hold on a session; the conflict checker reads these. */
export const reservations = pgTable('reservations', {
  id: id(),
  playerId: uuid('player_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tournamentId: uuid('tournament_id').notNull().references(() => tournaments.id, { onDelete: 'cascade' }),
  sessionId: uuid('session_id').notNull().references(() => sessions.id, { onDelete: 'cascade' }),
  status: reservationStatus('status').notNull().default('confirmed'),
  createdAt: createdAt(),
}, (t) => [
  unique('reservations_once').on(t.playerId, t.sessionId),
  index('reservations_player_idx').on(t.playerId),
]);

/** Engine analysis of a finished game (one row per game, so each is analysed once). */
export const gameAnalyses = pgTable('game_analyses', {
  gameId: uuid('game_id').primaryKey().references(() => games.id, { onDelete: 'cascade' }),
  depth: integer('depth').notNull(),
  /** Per-side stats: { white: { analysedMoves, matchRate, acpl }, black: {...} }, or { error } if it failed. */
  summary: jsonb('summary').notNull(),
  createdAt: createdAt(),
});

/** Game chat. Spectators' messages are hidden from the players until the game ends. */
export const gameMessages = pgTable('game_messages', {
  id: id(),
  gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: text('role').$type<'white' | 'black' | 'spectator' | 'admin'>().notNull(),
  text: text('text').notNull(),
  createdAt: createdAt(),
}, (t) => [index('game_messages_game_idx').on(t.gameId, t.createdAt)]);

/** Engine review of a finished game, made on request. One per game. */
export const gameReviews = pgTable('game_reviews', {
  gameId: uuid('game_id').primaryKey().references(() => games.id, { onDelete: 'cascade' }),
  depth: integer('depth').notNull(),
  status: text('status').$type<'pending' | 'ready' | 'failed'>().notNull().default('pending'),
  /** Positions analysed so far, for a progress bar. */
  progress: integer('progress').notNull().default(0),
  /** One { best, bestSan, score } per position (score for the side to move). */
  evals: jsonb('evals').$type<{ best: string; bestSan: string | null; score: number; second?: { move: string; score: number } | null }[]>(),
  requestedBy: uuid('requested_by').references(() => users.id),
  createdAt: createdAt(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

/** A player's own notes on a game, per move (ply 0 = the whole game). Private to them. */
export const gameNotes = pgTable('game_notes', {
  gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  ply: integer('ply').notNull(),
  text: text('text').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.gameId, t.userId, t.ply] })]);

export const fairPlayReports = pgTable('fair_play_reports', {
  id: id(),
  gameId: uuid('game_id').notNull().references(() => games.id),
  playerId: uuid('player_id').notNull().references(() => users.id),
  riskLevel: riskLevel('risk_level').notNull(),
  evidence: jsonb('evidence').notNull(),
  status: reportStatus('status').notNull().default('open'),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: ts('reviewed_at'),
  /** The admin's reason, shown to the player when upheld. */
  decisionReason: text('decision_reason'),
  createdAt: createdAt(),
}, (t) => [unique('fair_play_reports_once').on(t.gameId, t.playerId)]);

export const appeals = pgTable('appeals', {
  id: id(),
  reportId: uuid('report_id').notNull().references(() => fairPlayReports.id),
  playerId: uuid('player_id').notNull().references(() => users.id),
  statement: text('statement').notNull(),
  decision: text('decision'),
  decidedBy: uuid('decided_by').references(() => users.id),
  decidedAt: ts('decided_at'),
  createdAt: createdAt(),
});

export const notifications = pgTable('notifications', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  message: text('message').notNull(),
  /** Dedupe key per user, e.g. game:<id>:soon, so a notice is sent once. */
  key: text('key'),
  /** Path in the web app to open. */
  link: text('link'),
  /** When the thing happens (e.g. a game's start), for the client to show in the user's zone. */
  at: ts('at'),
  readAt: ts('read_at'),
  createdAt: createdAt(),
}, (t) => [index('notifications_user_idx').on(t.userId, t.createdAt), unique('notifications_user_key').on(t.userId, t.key)]);

/** Every consequential admin action: who, when, what and why. */
export const auditLogs = pgTable('audit_logs', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  adminId: uuid('admin_id').notNull().references(() => users.id),
  action: text('action').notNull(),
  reason: text('reason').notNull(),
  details: jsonb('details').notNull().default({}),
  createdAt: createdAt(),
}, (t) => [index('audit_logs_admin_idx').on(t.adminId)]);

/** Browsers that agreed to receive push notifications (Web Push). One row per device. */
export const pushSubscriptions = pgTable('push_subscriptions', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  createdAt: createdAt(),
}, (t) => [index('push_subscriptions_user_idx').on(t.userId)]);
