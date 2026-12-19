import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api.ts';
import { useSession } from '../authentication/auth.tsx';
import { STATUS_LABEL, type TournamentSummary } from './types.ts';
import { useTimeFormat } from './time.ts';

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
    <div className="py-6">
      <h2 className="text-2xl font-semibold">Tournaments</h2>
      <p className="mt-1 text-sm text-stone-400">Times shown in {fmt.zone}.</p>
      {error && <p className="mt-6 text-red-400">Couldn't load tournaments. Is the server online?</p>}
      {!list && !error && <p className="mt-6 text-stone-400">Loading…</p>}
      {list?.length === 0 && <p className="mt-6 text-stone-400">No tournaments yet.</p>}
      <ul className="mt-4 grid gap-3">
        {list?.map((t) => (
          <li key={t.id}>
            <Link to={`/tournaments/${t.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-stone-800 p-4 hover:bg-stone-700">
              <div>
                <p className="font-semibold">{t.name}</p>
                <p className="text-sm text-stone-400">Starts {fmt.dateTime(t.startsAt)}</p>
              </div>
              <div className="text-right text-sm">
                <p className={t.status === 'registration_open' ? 'text-emerald-400' : 'text-stone-300'}>{STATUS_LABEL[t.status]}</p>
                <p className="text-stone-400">
                  {t.registered}/{t.maxParticipants} players{t.isRegistered ? ' · You are in' : ''}
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
