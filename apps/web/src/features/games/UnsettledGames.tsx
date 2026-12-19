import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, errorText } from '../../lib/api.ts';
import { btn } from '../../components/ui.ts';
import { useSession } from '../authentication/auth.tsx';

interface Unsettled {
  id: string;
  kind: 'league' | 'knockout' | 'armageddon';
  gameNumber: number;
  white: string;
  black: string;
  tournamentId: string;
  tournamentName: string;
  roundType: 'league' | 'knockout';
  roundNumber: number;
}

const RESULTS = [
  { result: '1-0', label: 'White wins' },
  { result: '1/2-1/2', label: 'Draw' },
  { result: '0-1', label: 'Black wins' },
] as const;

/**
 * Games that ended with both players gone. A knockout match can't move on
 * until its game has a result, so these show at the top of the admin page.
 * Hidden when there are none.
 */
export function UnsettledGames() {
  const s = useSession();
  const [games, setGames] = useState<Unsettled[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Unsettled[]>('/api/admin/games/unsettled', { token: s.token }).then(setGames).catch(() => setGames([]));
  }, [s.token]);
  useEffect(load, [load]);

  async function settle(id: string, result: string) {
    setBusy(id);
    setError(null);
    try {
      await api(`/api/admin/games/${id}/result`, { method: 'POST', token: s.token, body: { result } });
      setGames((gs) => gs.filter((g) => g.id !== id));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  if (!games.length) return null;
  return (
    <section aria-labelledby="unsettled-title" className="mt-10">
      <h2 id="unsettled-title" className="text-2xl font-semibold tracking-tight">Games needing a result</h2>
      <p className="mt-1 text-sm text-muted">Both players left these games. A knockout match waits until you set a result.</p>
      <ul className="mt-4 grid gap-3">
        {games.map((g) => (
          <li key={g.id} className="card p-4">
            <p className="font-semibold">
              <Link to={`/games/${g.id}`} className="hover:text-accent">{g.white} vs {g.black}</Link>
            </p>
            <p className="mt-0.5 text-sm text-muted">
              <Link to={`/tournaments/${g.tournamentId}`} className="hover:text-accent">{g.tournamentName}</Link>
              {' · '}{g.roundType === 'league' ? `League round ${g.roundNumber}` : `Knockout round ${g.roundNumber}`}
              {g.kind === 'armageddon' ? ' · Armageddon' : g.roundType === 'knockout' ? ` · Game ${g.gameNumber}` : ''}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {RESULTS.map((r) => (
                <button key={r.result} className={btn} disabled={busy === g.id} onClick={() => settle(g.id, r.result)}>{r.label}</button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
    </section>
  );
}
