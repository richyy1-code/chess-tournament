import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CalendarClock, Check, Timer, Users } from 'lucide-react';
import { formatTimeControl } from '@ct/shared-types';
import { api } from '../../lib/api.ts';
import { useSession } from '../authentication/auth.tsx';
import { STATUS_LABEL, type TournamentSummary } from './types.ts';
import { useTimeFormat } from './time.ts';
import { StatusChip } from './StatusChip.tsx';
import { LiveGames } from '../gameplay/LiveGames.tsx';

export function TournamentsPage() {
  const s = useSession();
  const fmt = useTimeFormat();
  const [list, setList] = useState<TournamentSummary[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    api<TournamentSummary[]>('/api/tournaments', { token: s.token, signal: ctrl.signal })
      .then(setList)
      .catch(() => !ctrl.signal.aborted && setError(true));
    return () => ctrl.abort();
  }, [s.token, s.signedIn]);

  return (
    <div>
      <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
        Tournaments
      </h1>
      <p className="mt-2 text-muted">A Swiss league, then a knockout. Every game is played at a set time.</p>
      <LiveGames />

      {error && <p className="mt-10 text-rose-700">Couldn't load tournaments.</p>}
      {!list && !error && (
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {[0, 1].map((i) => <div key={i} className="card h-36 animate-pulse" />)}
        </div>
      )}
      {list?.length === 0 && <p className="mt-10 text-muted">No tournaments yet.</p>}

      <ul className="stagger mt-8 grid gap-4 sm:grid-cols-2">
        {list?.map((t, i) => (
          <li key={t.id} style={{ '--i': i } as React.CSSProperties}>
            <Link to={`/tournaments/${t.id}`} aria-label={`${t.name}, ${STATUS_LABEL[t.status]}`} className="card card-hover flex h-full flex-col gap-4 p-5">
              <div className="flex items-start justify-between gap-3">
                <p className="text-lg font-semibold leading-snug">{t.name}</p>
                <StatusChip status={t.status} />
              </div>
              <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ink-soft">
                <span className="flex items-center gap-1.5"><CalendarClock className="size-4 text-accent" />{fmt.dateTime(t.startsAt)}</span>
                <span className="flex items-center gap-1.5"><Users className="size-4 text-accent" />{t.registered !== null ? `${t.registered}/${t.maxParticipants}` : `Up to ${t.maxParticipants}`}</span>
                {t.timeControl && <span className="flex items-center gap-1.5"><Timer className="size-4 text-accent" />{formatTimeControl(t.timeControl)}</span>}
                {t.isRegistered && <span className="chip border-emerald-200 bg-emerald-50 text-emerald-700"><Check className="size-3.5" />You're in</span>}
              </div>
              {t.registered !== null && (
                <div className="h-1.5 overflow-hidden rounded-full bg-ink/[0.06]">
                  <div className="h-full rounded-full bg-accent transition-[width] duration-700"
                    style={{ width: `${Math.min(100, (t.registered / t.maxParticipants) * 100)}%` }} />
                </div>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
