import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { api, type TokenGetter } from '../../lib/api.ts';
import { btnPrimary } from '../../components/ui.ts';

interface Row { id: string; status: string; white: string; black: string; scheduledStart: string | null }

/**
 * After a game, point the player straight to their next one: in a knockout
 * match the next game starts a minute later, so there's no time to hunt
 * for it.
 */
export function NextGame({ after, token, me }: { after: string; token: TokenGetter; me?: string }) {
  const [next, setNext] = useState<Row | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let stop = false;
    const load = () =>
      api<Row[]>('/api/me/games', { token })
        .then((rows) => {
          if (stop) return;
          const soon = rows
            .filter((r) => r.id !== after && (r.status === 'in_progress' || (r.status === 'scheduled' && r.scheduledStart && Date.parse(r.scheduledStart) - Date.now() < 30 * 60_000)))
            .sort((a, b) => Date.parse(a.scheduledStart ?? '') - Date.parse(b.scheduledStart ?? ''));
          setNext(soon[0] ?? null);
        })
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 5000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [after, token]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  if (!next) return null;
  const opp = next.white === me ? next.black : next.white;
  const left = next.scheduledStart ? Math.max(0, Math.ceil((Date.parse(next.scheduledStart) - now) / 1000)) : 0;
  const when = next.status === 'in_progress' || left === 0
    ? 'has started'
    : `starts in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return (
    <div className="reveal rounded-2xl border border-accent/40 bg-accent/10 p-4" role="status">
      <p className="font-semibold">Your next game against {opp} {when}.</p>
      <Link to={`/games/${next.id}`} className={`${btnPrimary} mt-3 w-full`}>Go to the board <ArrowRight className="size-4" aria-hidden /></Link>
    </div>
  );
}
