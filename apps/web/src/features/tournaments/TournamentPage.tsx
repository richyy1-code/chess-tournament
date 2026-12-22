import { RULES, formatTimeControl } from '@ct/shared-types';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { SignInButton } from '@clerk/react';
import { CalendarClock, ChevronDown, Hourglass, Plus, Check, Timer, Users } from 'lucide-react';
import { ApiError, api } from '../../lib/api.ts';
import { btn, btnPrimary } from '../../components/ui.ts';
import { SwapIcon, usePulse } from '../../components/motion.tsx';
import { useSession } from '../authentication/auth.tsx';
import { type ScheduleItem, type TournamentDetail } from './types.ts';
import { useTimeFormat } from './time.ts';
import { NextGame, Rounds, Standings } from './Progress.tsx';
import { LiveGames, useLiveCount } from '../gameplay/LiveGames.tsx';
import { StatusChip } from './StatusChip.tsx';

type Tab = 'live' | 'standings' | 'bracket' | 'rounds' | 'schedule' | 'players';

/** What to show first: games in play while it runs, results after, the schedule before. */
function defaultTab(status: string, hasKo: boolean): Tab {
  if (status === 'league' || status === 'knockout') return 'live';
  if (status === 'completed') return hasKo ? 'bracket' : 'standings';
  return 'schedule';
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="card p-6 text-center text-sm text-muted">{children}</p>;
}

interface Conflict { tournament: string; existing: { start: string; end: string } }

function label(s: ScheduleItem) {
  if (s.type === 'league') return `League round ${s.round}`;
  return s.slot === 4 ? `Knockout round ${s.round}, Armageddon` : `Knockout round ${s.round}, game ${s.slot}`;
}

function Stat({ icon, label: l, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-ink/[0.03] p-3">
      <dt className="flex items-center gap-1.5 text-xs uppercase tracking-wide text-muted">{icon}{l}</dt>
      <dd className="mt-1 font-medium">{value}</dd>
    </div>
  );
}

export function TournamentPage() {
  const { id } = useParams();
  const s = useSession();
  const fmt = useTimeFormat();
  const pulse = usePulse();
  const [t, setT] = useState<TournamentDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; conflicts?: Conflict[] } | null>(null);
  // The open tab lives in the address (?tab=), so refreshing or sharing keeps it.
  const [params, setParams] = useSearchParams();
  const chosen = params.get('tab') as Tab | null;
  const pickTab = (id: Tab) => setParams((p) => { p.set('tab', id); return p; }, { replace: true });
  const liveCount = useLiveCount(id);

  const load = useCallback(() => {
    api<TournamentDetail>(`/api/tournaments/${id}`, { token: s.token })
      .then(setT)
      .catch(() => setMissing(true));
  }, [id, s.token]);
  useEffect(load, [load, s.signedIn]);
  // While games are being played, refresh results and pairings.
  const running = t?.status === 'league' || t?.status === 'knockout';
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [running, load]);

  async function act(method: 'POST' | 'DELETE') {
    if (!t) return;
    const before = t;
    const joining = method === 'POST';
    // Respond instantly, then confirm with the server (and roll back on error).
    setT({ ...t, isRegistered: joining, registered: t.registered === null ? null : t.registered + (joining ? 1 : -1) });
    setBusy(true);
    setMsg(null);
    try {
      await api(`/api/tournaments/${id}/registration`, { method, token: s.token });
      setMsg({ ok: true, text: joining ? "You're registered." : 'You have withdrawn.' });
      if (joining) pulse.pulse();
      load();
    } catch (e) {
      setT(before);
      const body = e instanceof ApiError ? (e.body as { message?: string; details?: { conflicts?: Conflict[] } }) : null;
      setMsg({ ok: false, text: body?.message ?? 'Something went wrong. Try again.', conflicts: body?.details?.conflicts });
    } finally {
      setBusy(false);
    }
  }

  if (missing) return <p className="py-16 text-center text-muted">Tournament not found.</p>;
  if (!t) return <div className="card h-64 animate-pulse" />;
  const open = t.status === 'registration_open';
  const full = t.full;
  const schedule = showAll ? t.schedule : t.schedule.slice(0, 8);
  const hasKo = t.rounds.some((r) => r.type === 'knockout' && r.pairings.length);
  const tabs: { id: Tab; label: string; count?: number }[] = [
    ...(running ? [{ id: 'live' as const, label: 'Live', count: liveCount || undefined }] : []),
    ...(t.standings.length || running ? [{ id: 'standings' as const, label: 'Standings' }] : []),
    ...(hasKo ? [{ id: 'bracket' as const, label: 'Bracket' }] : []),
    ...(t.rounds.some((r) => r.type === 'league' && r.pairings.length) ? [{ id: 'rounds' as const, label: 'League rounds' }] : []),
    { id: 'schedule', label: 'Schedule' },
    // Before games begin, only admins see who entered; once they begin, everyone does.
    ...(t.registered !== null || t.players.length ? [{ id: 'players' as const, label: 'Players', count: t.players.length }] : []),
  ];
  const tab: Tab = tabs.some((x) => x.id === chosen) ? chosen! : defaultTab(t.status, hasKo);

  return (
    <div>
      <section className="min-w-0">
        <div className="card relative overflow-hidden p-6">
          <StatusChip status={t.status} />
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">{t.name}</h1>
          {t.description && <p className="mt-2 max-w-prose text-ink-soft">{t.description}</p>}
          <dl className="mt-5 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Stat icon={<CalendarClock className="size-3.5" />} label="Starts" value={fmt.dateTime(t.startsAt)} />
            <Stat icon={<Hourglass className="size-3.5" />} label="Entries close" value={fmt.dateTime(t.registrationClosesAt)} />
            <Stat icon={<Users className="size-3.5" />} label={t.registered !== null ? 'Players' : 'Max players'} value={t.registered !== null ? `${t.registered} / ${t.maxParticipants}` : `${t.maxParticipants}`} />
            <Stat icon={<Timer className="size-3.5" />} label="Time control" value={formatTimeControl(t.timeControl ?? RULES.standard)} />
          </dl>

          {open && (
            <div className="mt-6 flex flex-wrap items-center gap-3">
              {!s.enabled && <p className="text-sm text-muted">Sign-in isn't set up yet.</p>}
              {s.enabled && !s.signedIn && (
                <SignInButton mode="modal"><button className={`${btnPrimary} h-12 px-6`}>Sign in to register</button></SignInButton>
              )}
              {s.signedIn && !t.isRegistered && (
                <button className={`${btnPrimary} h-12 px-6`} disabled={busy || full} onClick={() => act('POST')}>
                  <Plus className="size-4" />{full ? 'Full' : 'Register'}
                </button>
              )}
              {s.signedIn && t.isRegistered && (
                <>
                  <span key={pulse.key} className={`chip h-12 rounded-xl border-emerald-200 bg-emerald-50 px-4 text-sm text-emerald-700 ${pulse.className}`}>
                    <SwapIcon on={!busy} a={<Hourglass className="size-4" />} b={<Check className="size-4" />} />
                    {busy ? 'Registering' : 'Registered'}
                  </span>
                  <button className={btn} disabled={busy} onClick={() => act('DELETE')}>Withdraw</button>
                </>
              )}
              {msg && <p role="status" className={msg.ok ? 'sr-only' : 'text-sm text-rose-700'}>{msg.text}</p>}
            </div>
          )}
          {msg?.conflicts && (
            <ul className="mt-3 space-y-1 text-sm text-rose-700">
              {msg.conflicts.map((c, i) => (
                <li key={i}>Clashes with {c.tournament}, {fmt.dateTime(c.existing.start)}</li>
              ))}
            </ul>
          )}
        </div>

        <NextGame t={t} meId={s.me?.id} />

        {/* One section at a time instead of one long page. */}
        <div role="tablist" aria-label="Tournament sections" className="sticky top-0 z-10 mt-6 flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface/95 p-1 backdrop-blur">
          {tabs.map((x) => (
            <button key={x.id} role="tab" id={`tab-${x.id}`} aria-selected={tab === x.id} aria-controls={`pane-${x.id}`}
              onClick={() => pickTab(x.id)}
              className={`flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium transition-colors ${tab === x.id ? 'bg-ink text-paper' : 'text-ink-soft hover:bg-ink/[0.05]'}`}>
              {x.label}
              {x.count !== undefined && <span className={`rounded-full px-1.5 text-xs tabular-nums ${tab === x.id ? 'bg-paper/20' : 'bg-ink/[0.06]'}`}>{x.count}</span>}
            </button>
          ))}
        </div>

        <div role="tabpanel" id={`pane-${tab}`} aria-labelledby={`tab-${tab}`} className="[&>*:first-child]:mt-4 [&>h3:first-child]:mt-5">
          {tab === 'live' && (liveCount ? <LiveGames tournamentId={t.id} all /> : <Empty>No games are being played right now.</Empty>)}
          {tab === 'standings' && (t.standings.length ? <Standings t={t} /> : <Empty>Standings appear after the first round.</Empty>)}
          {tab === 'bracket' && <Rounds t={t} part="knockout" />}
          {tab === 'rounds' && (t.rounds.some((r) => r.type === 'league' && r.pairings.length) ? <Rounds t={t} part="league" /> : <Empty>Pairings are published when the tournament starts.</Empty>)}
          {tab === 'schedule' && (
            <div className="card p-5">
              <ol className="divide-y divide-line">
                {schedule.map((x, i) => (
                  <li key={i} className="flex justify-between gap-4 py-2.5 text-sm">
                    <span>{label(x)}</span>
                    <span className="text-muted tabular-nums">{fmt.dateTime(x.startsAt)}</span>
                  </li>
                ))}
              </ol>
              {t.schedule.length > 8 && (
                <button className="mt-2 flex items-center gap-1 text-sm font-medium text-accent hover:text-accent" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
                  {showAll ? 'Show less' : `Show all ${t.schedule.length}`}
                  <ChevronDown className={`size-4 transition-transform duration-300 ${showAll ? 'rotate-180' : ''}`} />
                </button>
              )}
              <p className="mt-3 text-xs text-muted">These are the latest times. When games finish early, later games move up.</p>
            </div>
          )}
          {tab === 'players' && (
            <div className="card p-5">
              {t.players.length === 0 ? (
                <p className="text-sm text-muted">No one yet.</p>
              ) : (
                <ol className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                  {t.players.map((p) => (
                    <li key={p.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-ink/[0.03]">
                      <span className="grid size-7 place-items-center rounded-full bg-accent/15 text-accent text-xs font-semibold uppercase">{p.username[0]}</span>
                      <Link className="truncate hover:underline" to={`/players/${p.username}`}>{p.username}</Link>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
