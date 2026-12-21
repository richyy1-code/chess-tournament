import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Flame, Trophy } from 'lucide-react';
import type { HeadToHead, PlayerStats, WDL } from '@ct/shared-types';
import { useSession } from '../authentication/auth.tsx';
import { api, errorText } from '../../lib/api.ts';
import { StatusChip } from '../tournaments/StatusChip.tsx';
import { useTimeFormat } from '../tournaments/time.ts';

const outcome = (r: PlayerStats['recent'][number]) =>
  r.result === '1/2-1/2' ? 'D' : (r.result === '1-0') === (r.color === 'white') ? 'W' : 'L';
const OUTCOME_TONE = { W: 'bg-emerald-600 text-white', D: 'bg-line text-ink', L: 'bg-rose-700 text-white' } as const;

/** A player's public record: results, colours, tournaments and recent games. */
export function PlayerPage() {
  const { username = '' } = useParams();
  const fmt = useTimeFormat();
  const [p, setP] = useState<PlayerStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setP(null);
    api<PlayerStats>(`/api/players/${encodeURIComponent(username)}`).then(setP).catch((e) => setError(errorText(e)));
  }, [username]);

  if (error) return <p className="py-16 text-center text-rose-700">{error}</p>;
  if (!p) return <div className="card h-48 animate-pulse" />;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex flex-col gap-6">
        <header className="flex items-center gap-4">
          <span className="grid size-16 place-items-center rounded-full bg-accent font-display text-3xl font-semibold uppercase text-paper">{p.username[0]}</span>
          <div>
            <h1 className="text-4xl">{p.username}</h1>
            <p className="text-sm text-muted">Joined {fmt.date(p.joinedAt)}</p>
          </div>
        </header>
        {p.bio && <p className="max-w-prose text-ink-soft">{p.bio}</p>}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label="Games" value={p.games} />
          <Tile label="Score" value={`${p.score}%`} hint="Wins plus half the draws" />
          <Tile label="Wins" value={p.total.wins} />
          <Tile label="Win streak" value={p.winStreak} icon={p.winStreak >= 3 ? <Flame className="size-4 text-brass" aria-hidden /> : null} />
        </div>

        <HeadToHeadCard username={p.username} />

        <section className="card p-5">
          <h2 className="text-xl">Results</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Bar label="All games" r={p.total} />
            <Bar label="With White" r={p.asWhite} />
            <Bar label="With Black" r={p.asBlack} />
          </div>
        </section>

        <section className="card p-5">
          <h2 className="text-xl">Recent games</h2>
          {p.recent.length === 0 && <p className="mt-3 text-sm text-muted">No finished games yet.</p>}
          <ul className="mt-3 divide-y divide-line">
            {p.recent.map((g) => {
              const o = outcome(g);
              return (
                <li key={g.id} className="flex items-center gap-3 py-2.5">
                  <span className={`grid size-7 shrink-0 place-items-center rounded text-xs font-bold ${OUTCOME_TONE[o]}`} aria-label={{ W: 'Win', D: 'Draw', L: 'Loss' }[o]}>{o}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      <span className={`mr-1.5 inline-block size-2.5 rounded-full ring-1 ring-ink/30 ${g.color === 'white' ? 'bg-surface' : 'bg-ink'}`} aria-hidden />
                      vs <Link className="font-medium hover:underline" to={`/players/${g.opponent}`}>{g.opponent}</Link>
                    </span>
                    <span className="block truncate text-xs text-muted">{g.tournamentName ?? 'Friendly'}{g.endedAt && ` · ${fmt.date(g.endedAt)}`}</span>
                  </span>
                  <Link to={`/games/${g.id}`} className="text-sm text-accent hover:underline">View</Link>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <aside className="card self-start p-5">
        <h2 className="text-xl">Tournaments</h2>
        {p.tournaments.length === 0 && <p className="mt-3 text-sm text-muted">None yet.</p>}
        <ul className="mt-3 flex flex-col gap-3">
          {p.tournaments.map((t) => (
            <li key={t.id}>
              <Link to={`/tournaments/${t.id}`} className="font-medium hover:underline">{t.name}</Link>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                {t.champion ? <span className="chip border-brass/40 bg-brass/10 text-brass"><Trophy className="size-3.5" aria-hidden /> Champion</span> : <StatusChip status={t.status} />}
                {t.disqualified && <span className="chip border-rose-200 bg-rose-50 text-rose-700">Disqualified</span>}
                {t.leagueRank && <span>League #{t.leagueRank}{t.points !== null && `, ${t.points} pts`}</span>}
                {t.qualified && <span>Reached knockout</span>}
              </div>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

/** You against this player: the score and your games together. Only when signed in and looking at someone else. */
function HeadToHeadCard({ username }: { username: string }) {
  const s = useSession();
  const fmt = useTimeFormat();
  const [h, setH] = useState<HeadToHead | null>(null);
  const mine = s.me?.username?.toLowerCase() === username.toLowerCase();
  useEffect(() => {
    setH(null);
    if (!s.signedIn || mine) return;
    api<HeadToHead>(`/api/players/${encodeURIComponent(username)}/h2h`, { token: s.token }).then(setH).catch(() => setH(null));
  }, [username, s.signedIn, s.token, mine]);
  if (!s.signedIn || mine || !h) return null;
  const { wins, draws, losses } = h.total;
  const n = wins + draws + losses;
  return (
    <section className="card p-5" aria-label="Head to head">
      <h2 className="text-xl">Head to head</h2>
      {n === 0 ? (
        <p className="mt-3 text-sm text-muted">You haven't played {username} yet.</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center">
            <div className="min-w-0">
              <p className="truncate text-sm text-muted">You</p>
              <p className="font-display text-4xl font-semibold tabular-nums text-emerald-700">{wins + draws / 2}</p>
            </div>
            <p className="text-sm text-muted tabular-nums">{wins} W · {draws} D · {losses} L</p>
            <div className="min-w-0">
              <p className="truncate text-sm text-muted">{username}</p>
              <p className="font-display text-4xl font-semibold tabular-nums text-rose-700">{losses + draws / 2}</p>
            </div>
          </div>
          <div className="mt-3"><Bar label="" r={h.total} /></div>
          <ul className="mt-3 divide-y divide-line">
            {h.games.map((g) => {
              const o = outcome(g);
              return (
                <li key={g.id} className="flex items-center gap-3 py-2.5">
                  <span className={`grid size-7 shrink-0 place-items-center rounded text-xs font-bold ${OUTCOME_TONE[o]}`} aria-label={{ W: 'Win', D: 'Draw', L: 'Loss' }[o]}>{o}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">
                      <span className={`mr-1.5 inline-block size-2.5 rounded-full ring-1 ring-ink/30 ${g.color === 'white' ? 'bg-surface' : 'bg-ink'}`} aria-hidden />
                      You played {g.color}
                    </span>
                    <span className="block truncate text-xs text-muted">{g.tournamentName ?? 'Friendly'}{g.endedAt && ` · ${fmt.date(g.endedAt)}`}</span>
                  </span>
                  <Link to={`/games/${g.id}`} className="text-sm text-accent hover:underline">View</Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function Tile({ label, value, hint, icon }: { label: string; value: string | number; hint?: string; icon?: React.ReactNode }) {
  return (
    <div className="card p-4" title={hint}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 flex items-center gap-1.5 font-display text-3xl font-semibold tabular-nums">{value}{icon}</p>
    </div>
  );
}

function Bar({ label, r }: { label: string; r: WDL }) {
  const n = r.wins + r.draws + r.losses;
  const pct = (x: number) => (n ? (x / n) * 100 : 0);
  return (
    <div>
      {label && <p className="text-sm font-medium">{label}</p>}
      <div className={`${label ? 'mt-2' : ''} flex h-2.5 overflow-hidden rounded-full bg-line`} role="img" aria-label={`${r.wins} wins, ${r.draws} draws, ${r.losses} losses`}>
        <div className="bg-emerald-600" style={{ width: `${pct(r.wins)}%` }} />
        <div className="bg-ink/25" style={{ width: `${pct(r.draws)}%` }} />
        <div className="bg-rose-700" style={{ width: `${pct(r.losses)}%` }} />
      </div>
      <p className="mt-1.5 text-xs text-muted tabular-nums">{r.wins} W · {r.draws} D · {r.losses} L</p>
    </div>
  );
}
