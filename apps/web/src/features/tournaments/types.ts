import type { TournamentStatus } from '@ct/shared-types';

export interface TournamentSummary {
  id: string;
  name: string;
  status: TournamentStatus;
  startsAt: string;
  registrationClosesAt: string;
  maxParticipants: number;
  leagueRounds: number | null;
  registered: number;
  isRegistered: boolean;
}

export interface ScheduleItem {
  type: 'league' | 'knockout';
  round: number;
  slot: number;
  startsAt: string;
  endsAt: string;
}

export interface TournamentDetail extends TournamentSummary {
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
