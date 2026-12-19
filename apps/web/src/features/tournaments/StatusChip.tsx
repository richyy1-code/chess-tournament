import type { TournamentStatus } from '@ct/shared-types';
import { STATUS_LABEL } from './types.ts';

const TONE: Record<TournamentStatus, string> = {
  draft: 'text-zinc-300',
  registration_open: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200',
  registration_closed: 'border-sky-400/30 bg-sky-400/10 text-sky-200',
  league: 'border-fuchsia-400/30 bg-fuchsia-400/10 text-fuchsia-200',
  knockout: 'border-amber-400/30 bg-amber-400/10 text-amber-200',
  completed: 'text-zinc-300',
  suspended: 'border-rose-400/30 bg-rose-400/10 text-rose-200',
  cancelled: 'text-zinc-400',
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
