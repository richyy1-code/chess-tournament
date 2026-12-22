import type { TimeControl, TournamentStatus } from '@ct/shared-types';

export interface TournamentSummary {
  id: string;
  name: string;
  status: TournamentStatus;
  startsAt: string;
  registrationClosesAt: string;
  maxParticipants: number;
  leagueRounds: number | null;
  timeControl: TimeControl;
  /** Admins only; null for everyone else. */
  registered: number | null;
  full: boolean;
  isRegistered: boolean;
}

export interface ScheduleItem {
  type: 'league' | 'knockout';
  round: number;
  slot: number;
  startsAt: string;
  endsAt: string;
}

export interface TournamentDetail extends TournamentSummary, TournamentProgress {
  description: string | null;
  players: { id: string; username: string }[];
  schedule: ScheduleItem[];
}

export const STATUS_LABEL: Record<TournamentStatus, string> = {
  draft: 'Draft',
  registration_open: 'Registration open',
  registration_closed: 'Registration closed',
  league: 'League in progress',
  knockout: 'Knockout in progress',
  completed: 'Completed',
  suspended: 'Suspended',
  cancelled: 'Cancelled',
};

export interface StandingRow {
  playerId: string;
  username: string;
  points: number;
  gamesPlayed: number;
  hadBye: boolean;
  tiebreaks: { buchholz?: number; sonnebornBerger?: number; wins?: number };
  rank: number | null;
  qualified: boolean;
}

export interface RoundGame {
  id: string;
  gameNumber: number;
  kind: 'league' | 'knockout' | 'armageddon' | 'friendly';
  status: 'scheduled' | 'in_progress' | 'completed' | 'aborted';
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  whitePlayerId: string;
  blackPlayerId: string;
  scheduledStart: string | null;
}

export interface RoundPairing {
  id: string;
  board: number;
  whitePlayerId: string;
  blackPlayerId: string | null;
  status: string;
  winnerId: string | null;
  games: RoundGame[];
}

export interface Round {
  type: 'league' | 'knockout';
  round: number;
  completed: boolean;
  pairings: RoundPairing[];
}

export interface TournamentProgress {
  standings: StandingRow[];
  rounds: Round[];
}
