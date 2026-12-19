import type { TournamentStatus } from '@ct/shared-types';
import { STATUS_LABEL } from './types.ts';

const TONE: Record<TournamentStatus, string> = {
  draft: 'text-ink-soft',
  registration_open: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  registration_closed: 'border-sky-200 bg-sky-50 text-sky-700',
  league: 'border-accent/40 bg-accent/10 text-accent',
  knockout: 'border-amber-200 bg-amber-50 text-amber-700',
  completed: 'text-ink-soft',
  suspended: 'border-rose-200 bg-rose-50 text-rose-700',
  cancelled: 'text-muted',
};

const LIVE: TournamentStatus[] = ['registration_open', 'league', 'knockout'];

export function StatusChip({ status }: { status: TournamentStatus }) {
  return (
    <span className={`chip shrink-0 ${TONE[status]}`}>
      {LIVE.includes(status) && <span className="size-1.5 rounded-full bg-current" />}
      {STATUS_LABEL[status]}
    </span>
  );
}
