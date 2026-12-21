import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { Round, RoundGame, RoundPairing, TournamentDetail } from './types.ts';
import { useTimeFormat } from './time.ts';

type Names = Map<string, string>;

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function until(ms: number) {
  if (ms <= 0) return 'now';
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}h ${m}m`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

/** The signed-in player's next or current game, with a live countdown. */
export function NextGame({ t, meId }: { t: TournamentDetail; meId?: string }) {
  const now = useNow();
  const fmt = useTimeFormat();
  if (!meId) return null;
  const mine = t.rounds
    .flatMap((r) => r.pairings.flatMap((p) => p.games))
    .filter((g) => (g.whitePlayerId === meId || g.blackPlayerId === meId) && (g.status === 'scheduled' || g.status === 'in_progress'))
    .sort((a, b) => (a.scheduledStart ?? '').localeCompare(b.scheduledStart ?? ''));
  const g = mine[0];
  if (!g) return null;
  const names: Names = new Map(t.players.map((p) => [p.id, p.username]));
  const white = g.whitePlayerId === meId;
  const opponent = names.get(white ? g.blackPlayerId : g.whitePlayerId) ?? 'your opponent';
  const live = g.status === 'in_progress';
  return (
    <div className="relative mt-6 flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-xl border border-accent/30 bg-accent text-paper p-5">
      <div>
        <p className="text-sm text-paper/75">{live ? 'Your game is live' : 'Your next game'}</p>
        <p className="font-semibold">
          vs {opponent}, you play {white ? 'White' : 'Black'}
          {g.kind === 'armageddon' && ' (Armageddon)'}
        </p>
        {!live && g.scheduledStart && (
          <p className="text-sm text-paper/75">
            {fmt.dateTime(g.scheduledStart)}, starts in <span className="tabular-nums">{until(Date.parse(g.scheduledStart) - now)}</span>
          </p>
        )}
      </div>
      <Link to={`/games/${g.id}`} className="inline-flex h-12 items-center rounded-lg bg-paper px-6 text-sm font-semibold text-ink transition hover:bg-white active:scale-[0.97]">
        {live ? 'Play now' : 'Open board'}
      </Link>
    </div>
  );
}

export function Standings({ t }: { t: TournamentDetail }) {
  if (!t.standings.length) return null;
  const ko = t.status === 'knockout' || t.status === 'completed';
  return (
    <>
      <h3 className="mt-10 text-xl font-semibold tracking-tight">League standings</h3>
      <div className="mt-3 overflow-x-auto card">
        <table className="w-full text-sm">
          <thead className="text-left text-muted">
            <tr>
              <th className="px-3 py-2">#</th><th className="px-3 py-2">Player</th><th className="px-3 py-2 text-right">Pts</th>
              <th className="px-3 py-2 text-right">Played</th><th className="px-3 py-2 text-right">Buchholz</th>
              <th className="px-3 py-2 text-right">SB</th><th className="px-3 py-2 text-right">Wins</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line tabular-nums">
            {t.standings.map((s) => (
              <tr key={s.playerId} className={ko && s.qualified ? 'bg-emerald-50' : ''}>
                <td className="px-3 py-2">{s.rank ?? '–'}</td>
                <td className="px-3 py-2"><Link className="hover:underline" to={`/players/${s.username}`}>{s.username}</Link>{s.hadBye && <span className="ml-1 text-xs text-muted">(bye)</span>}</td>
                <td className="px-3 py-2 text-right font-semibold">{s.points}</td>
                <td className="px-3 py-2 text-right">{s.gamesPlayed}</td>
                <td className="px-3 py-2 text-right">{s.tiebreaks.buchholz ?? 0}</td>
                <td className="px-3 py-2 text-right">{s.tiebreaks.sonnebornBerger ?? 0}</td>
                <td className="px-3 py-2 text-right">{s.tiebreaks.wins ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function score(g: RoundGame) {
  if (g.status === 'in_progress') return 'live';
  if (g.status !== 'completed') return 'vs';
  return g.result === '1/2-1/2' ? '½–½' : g.result.replace('-', '–');
}

function LeaguePairing({ p, names }: { p: RoundPairing; names: Names }) {
  const g = p.games[0];
  const row = (
    <>
      <span className="truncate">{names.get(p.whitePlayerId)}</span>
      <span className="text-center text-ink-soft tabular-nums">{p.blackPlayerId ? (g ? score(g) : 'vs') : 'bye'}</span>
      <span className="truncate text-right">{p.blackPlayerId ? names.get(p.blackPlayerId) : ''}</span>
    </>
  );
  const cls = 'grid grid-cols-[1fr_4rem_1fr] gap-2 px-4 py-2 text-sm';
  return g ? <Link to={`/games/${g.id}`} className={`${cls} hover:bg-ink/[0.03]`}>{row}</Link> : <div className={cls}>{row}</div>;
}

/** Match score for player A (white in game 1), counting only the regular games. */
function matchScore(p: RoundPairing) {
  let a = 0;
  let b = 0;
  for (const g of p.games) {
    if (g.status !== 'completed' || g.kind === 'armageddon') continue;
    const aWhite = g.whitePlayerId === p.whitePlayerId;
    if (g.result === '1/2-1/2') { a += 0.5; b += 0.5; }
    else if ((g.result === '1-0') === aWhite) a += 1;
    else b += 1;
  }
  return [a, b];
}

function KnockoutMatch({ p, names }: { p: RoundPairing; names: Names }) {
  const [a, b] = matchScore(p);
  const side = (id: string, pts: number) => (
    <div className={`flex justify-between gap-3 ${p.winnerId === id ? 'font-semibold text-emerald-700' : p.winnerId ? 'text-muted' : ''}`}>
      <span className="truncate">{names.get(id)}</span>
      <span className="tabular-nums">{pts}</span>
    </div>
  );
  return (
    <div className="card p-3 text-sm">
      {side(p.whitePlayerId, a)}
      {p.blackPlayerId && side(p.blackPlayerId, b)}
      <div className="mt-2 flex flex-wrap gap-1">
        {p.games.map((g) => (
          <Link key={g.id} to={`/games/${g.id}`} className="rounded bg-ink/[0.06] px-2 py-0.5 text-xs hover:bg-ink/[0.06]" title={g.kind === 'armageddon' ? 'Armageddon' : `Game ${g.gameNumber}`}>
            {g.kind === 'armageddon' ? 'A' : `G${g.gameNumber}`} {score(g)}
          </Link>
        ))}
      </div>
    </div>
  );
}

/** League pairings and the knockout bracket; `part` shows only one of them (tournament page tabs). */
export function Rounds({ t, part }: { t: TournamentDetail; part?: 'league' | 'knockout' }) {
  if (!t.rounds.length) return null;
  const names: Names = new Map(t.players.map((p) => [p.id, p.username]));
  // Players who withdrew after playing may be missing from the list; standings still have them.
  for (const s of t.standings) if (!names.has(s.playerId)) names.set(s.playerId, s.username);
  const league = part === 'knockout' ? [] : t.rounds.filter((r) => r.type === 'league');
  const ko = part === 'league' ? [] : t.rounds.filter((r) => r.type === 'knockout');
  const koTitle = (r: Round) => {
    const left = r.pairings.length * 2;
    return left === 2 ? 'Final' : left === 4 ? 'Semi-finals' : left === 8 ? 'Quarter-finals' : `Knockout round ${r.round}`;
  };
  return (
    <>
      {ko.length > 0 && (
        <>
          <h3 className="mt-10 text-xl font-semibold tracking-tight">Knockout bracket</h3>
          <div className="mt-3 grid gap-4 overflow-x-auto pb-2" style={{ gridTemplateColumns: `repeat(${ko.length}, minmax(11rem, 1fr))` }}>
            {ko.map((r) => (
              <div key={r.round} className="flex flex-col justify-around gap-3">
                <p className="text-xs uppercase tracking-wide text-muted">{koTitle(r)}</p>
                {r.pairings.map((p) => <KnockoutMatch key={p.id} p={p} names={names} />)}
              </div>
            ))}
          </div>
        </>
      )}
      {league.length > 0 && (
        <>
          <h3 className="mt-10 text-xl font-semibold tracking-tight">League rounds</h3>
          {[...league].reverse().map((r) => (
            <div key={r.round} className="mt-3">
              <p className="text-sm text-muted">Round {r.round}{r.completed ? '' : ' (in progress)'}</p>
              <div className="mt-1 divide-y divide-line card">
                {r.pairings.map((p) => <LeaguePairing key={p.id} p={p} names={names} />)}
              </div>
            </div>
          ))}
        </>
      )}
    </>
  );
}
