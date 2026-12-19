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
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4">
      <div>
        <p className="text-sm text-amber-300">{live ? 'Your game is live' : 'Your next game'}</p>
        <p className="font-semibold">
          vs {opponent}, you play {white ? 'White' : 'Black'}
          {g.kind === 'armageddon' && ' (Armageddon)'}
        </p>
        {!live && g.scheduledStart && (
          <p className="text-sm text-stone-300">
            {fmt.dateTime(g.scheduledStart)}, starts in <span className="tabular-nums">{until(Date.parse(g.scheduledStart) - now)}</span>
          </p>
        )}
      </div>
      <Link to={`/games/${g.id}`} className="rounded-md bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-900 hover:bg-amber-400">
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
      <h3 className="mt-8 text-lg font-semibold">League standings</h3>
      <p className="text-sm text-stone-400">Tiebreaks: Buchholz, then Sonneborn-Berger, then wins, then rating.{ko && ' Highlighted players qualified for the knockout.'}</p>
      <div className="mt-3 overflow-x-auto rounded-lg bg-stone-800/60">
        <table className="w-full text-sm">
          <thead className="text-left text-stone-400">
            <tr>
              <th className="px-3 py-2">#</th><th className="px-3 py-2">Player</th><th className="px-3 py-2 text-right">Pts</th>
              <th className="px-3 py-2 text-right">Played</th><th className="px-3 py-2 text-right">Buchholz</th>
              <th className="px-3 py-2 text-right">SB</th><th className="px-3 py-2 text-right">Wins</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-800 tabular-nums">
            {t.standings.map((s) => (
              <tr key={s.playerId} className={ko && s.qualified ? 'bg-emerald-500/10' : ''}>
                <td className="px-3 py-2">{s.rank ?? '–'}</td>
                <td className="px-3 py-2">{s.username}{s.hadBye && <span className="ml-1 text-xs text-stone-400">(bye)</span>}</td>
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
      <span className="text-center text-stone-300 tabular-nums">{p.blackPlayerId ? (g ? score(g) : 'vs') : 'bye'}</span>
      <span className="truncate text-right">{p.blackPlayerId ? names.get(p.blackPlayerId) : ''}</span>
    </>
  );
  const cls = 'grid grid-cols-[1fr_4rem_1fr] gap-2 px-4 py-2 text-sm';
  return g ? <Link to={`/games/${g.id}`} className={`${cls} hover:bg-stone-700/60`}>{row}</Link> : <div className={cls}>{row}</div>;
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
    <div className={`flex justify-between gap-3 ${p.winnerId === id ? 'font-semibold text-emerald-300' : p.winnerId ? 'text-stone-400' : ''}`}>
      <span className="truncate">{names.get(id)}</span>
      <span className="tabular-nums">{pts}</span>
    </div>
  );
  return (
    <div className="rounded-lg bg-stone-800/60 p-3 text-sm">
      {side(p.whitePlayerId, a)}
      {p.blackPlayerId && side(p.blackPlayerId, b)}
      <div className="mt-2 flex flex-wrap gap-1">
        {p.games.map((g) => (
          <Link key={g.id} to={`/games/${g.id}`} className="rounded bg-stone-700 px-2 py-0.5 text-xs hover:bg-stone-600" title={g.kind === 'armageddon' ? 'Armageddon' : `Game ${g.gameNumber}`}>
            {g.kind === 'armageddon' ? 'A' : `G${g.gameNumber}`} {score(g)}
          </Link>
        ))}
      </div>
    </div>
  );
}

export function Rounds({ t }: { t: TournamentDetail }) {
  if (!t.rounds.length) return null;
  const names: Names = new Map(t.players.map((p) => [p.id, p.username]));
  // Players who withdrew after playing may be missing from the list; standings still have them.
  for (const s of t.standings) if (!names.has(s.playerId)) names.set(s.playerId, s.username);
  const league = t.rounds.filter((r) => r.type === 'league');
  const ko = t.rounds.filter((r) => r.type === 'knockout');
  const koTitle = (r: Round) => {
    const left = r.pairings.length * 2;
    return left === 2 ? 'Final' : left === 4 ? 'Semi-finals' : left === 8 ? 'Quarter-finals' : `Knockout round ${r.round}`;
  };
  return (
    <>
      {ko.length > 0 && (
        <>
          <h3 className="mt-8 text-lg font-semibold">Knockout bracket</h3>
          <p className="text-sm text-stone-400">Three games per match. If it's tied, one Armageddon game decides it, and Black advances on a draw.</p>
          <div className="mt-3 grid gap-4" style={{ gridTemplateColumns: `repeat(${ko.length}, minmax(10rem, 1fr))` }}>
            {ko.map((r) => (
              <div key={r.round} className="flex flex-col justify-around gap-3">
                <p className="text-xs uppercase tracking-wide text-stone-400">{koTitle(r)}</p>
                {r.pairings.map((p) => <KnockoutMatch key={p.id} p={p} names={names} />)}
              </div>
            ))}
          </div>
        </>
      )}
      {league.length > 0 && (
        <>
          <h3 className="mt-8 text-lg font-semibold">League rounds</h3>
          {[...league].reverse().map((r) => (
            <div key={r.round} className="mt-3">
              <p className="text-sm text-stone-400">Round {r.round}{r.completed ? '' : ' (in progress)'}</p>
              <div className="mt-1 divide-y divide-stone-800 rounded-lg bg-stone-800/60">
                {r.pairings.map((p) => <LeaguePairing key={p.id} p={p} names={names} />)}
              </div>
            </div>
          ))}
        </>
      )}
    </>
  );
}
