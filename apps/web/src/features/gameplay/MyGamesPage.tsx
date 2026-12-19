import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api.ts';
import { useSession } from '../authentication/auth.tsx';

interface Row { id: string; status: string; result: string; kind: string; white: string; black: string; startedAt: string | null }

export function MyGamesPage() {
  const s = useSession();
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    if (!s.signedIn) return;
    const load = () => api<Row[]>('/api/me/games', { token: s.token }).then(setRows).catch(() => setRows([]));
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [s.signedIn, s.token]);
  if (!s.signedIn) return <p className="py-8 text-stone-400">Sign in to see your games.</p>;
  return (
    <div className="py-6">
      <h2 className="text-2xl font-semibold">My games</h2>
      {rows?.length === 0 && <p className="mt-4 text-stone-400">No games yet. Games appear here when a round starts.</p>}
      <ul className="mt-4 grid gap-2">
        {rows?.map((g) => (
          <li key={g.id}>
            <Link to={`/games/${g.id}`} className="flex justify-between rounded-lg bg-stone-800 p-3 hover:bg-stone-700">
              <span>{g.white} vs {g.black}</span>
              <span className={g.status === 'in_progress' ? 'font-semibold text-amber-300' : 'text-stone-400'}>
                {g.status === 'in_progress' ? 'Live now' : g.status === 'scheduled' ? 'Scheduled' : g.result}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
