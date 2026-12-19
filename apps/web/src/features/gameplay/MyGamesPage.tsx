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
  if (!s.signedIn) return <p className="py-16 text-center text-muted">Sign in to see your games.</p>;
  return (
    <div>
      <h1 className="text-4xl font-semibold tracking-tight">My games</h1>
      {rows?.length === 0 && <p className="mt-6 text-muted">No games yet.</p>}
      <ul className="stagger mt-6 grid gap-2">
        {rows?.map((g, i) => (
          <li key={g.id} style={{ '--i': i } as React.CSSProperties}>
            <Link to={`/games/${g.id}`} className="card card-hover flex items-center justify-between gap-3 px-4 py-3.5">
              <span className="font-medium">{g.white} vs {g.black}</span>
              {g.status === 'in_progress'
                ? <span className="chip border-accent/40 bg-accent/10 text-accent"><span className="size-1.5 animate-pulse rounded-full bg-current" />Live now</span>
                : <span className="text-sm text-muted tabular-nums">{g.status === 'scheduled' ? 'Scheduled' : g.result.replace('1/2-1/2', '½–½')}</span>}
            </Link>
            {(g.status === 'completed' || g.status === 'aborted') && (
              <Link to={`/games/${g.id}/review`} className="mt-1 ml-4 inline-block text-xs text-accent hover:underline">Review</Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
