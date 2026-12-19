export type ReportStatus = 'open' | 'reviewing' | 'dismissed' | 'upheld';
export type Risk = 'low' | 'medium' | 'high';

export interface Evidence {
  side: 'white' | 'black';
  depth: number;
  analysedMoves: number;
  matchRate: number;
  acpl: number;
  thresholds: { matchRate: number; acpl: number };
  moves: { ply: number; played: string; best: string; loss: number }[];
}

export interface Report {
  id: string;
  gameId: string;
  playerId: string;
  username: string | null;
  riskLevel: Risk;
  status: ReportStatus;
  evidence: Evidence;
  decisionReason: string | null;
  reviewedAt: string | null;
  createdAt: string;
  tournamentId: string;
  tournamentName: string;
  roundType: 'league' | 'knockout';
  roundNumber: number;
}

export interface Appeal {
  id: string;
  reportId: string;
  statement: string;
  decision: string | null;
  decidedAt: string | null;
  createdAt: string;
  username?: string | null;
}

export type MyReport = Omit<Report, 'evidence' | 'riskLevel'> & { appeal: Appeal | null };

export const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Move number and side for a half-move, e.g. 23 → "12." and 24 → "12…". */
export const moveNo = (ply: number) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '…'}`;
