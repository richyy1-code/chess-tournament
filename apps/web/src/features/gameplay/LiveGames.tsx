import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Radio } from 'lucide-react';
import { api } from '../../lib/api.ts';

interface LiveGame {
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

const label = (g: LiveGame) =>
  g.kind === 'armageddon' ? 'Armageddon' : g.roundType === 'league' ? `Round ${g.roundNumber}` : `Knockout ${g.roundNumber} · game ${g.gameNumber}`;

function useLiveList() {
  const [list, setList] = useState<LiveGame[]>([]);
  useEffect(() => {
    let stop = false;
    const load = () => api<LiveGame[]>('/api/games/live').then((l) => !stop && setList(l)).catch(() => undefined);
    void load();
    const t = setInterval(load, 20_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);
  return list;
}

/** How many of a tournament's games are being played now (for its Live tab). */
export function useLiveCount(tournamentId?: string) {
  const list = useLiveList();
  return list.filter((g) => !tournamentId || g.tournamentId === tournamentId).length;
}

/** Tournament games being played now. Anyone can watch. Hidden when none. `all` lists every game, not the first 9. */
export function LiveGames({ tournamentId, all }: { tournamentId?: string; all?: boolean }) {
  const list = useLiveList();
  const shown = tournamentId ? list.filter((g) => g.tournamentId === tournamentId) : list;
  if (!shown.length) return null;

  return (
    <section aria-labelledby="live-title" className="mt-8">
      <h2 id="live-title" className="flex items-center gap-2 text-lg font-semibold tracking-tight">
        <span className="relative flex size-2.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-rose-400 opacity-75 motion-reduce:animate-none" />
          <span className="relative inline-flex size-2.5 rounded-full bg-rose-500" />
        </span>
        Live now
      </h2>
      <ul className="stagger mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(all ? shown : shown.slice(0, 9)).map((g, i) => (
          <li key={g.id} style={{ '--i': i } as React.CSSProperties}>
            <Link to={`/games/${g.id}`} className="card card-hover flex items-center gap-3 p-4">
              <Radio className="size-5 shrink-0 text-rose-700" aria-hidden />
              <span className="min-w-0">
                <span className="block truncate font-semibold">{g.white} <span className="text-muted">vs</span> {g.black}</span>
                <span className="block truncate text-sm text-muted">{tournamentId ? label(g) : `${g.tournamentName} · ${label(g)}`}</span>
              </span>
              <span className="chip ml-auto shrink-0">Watch</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
