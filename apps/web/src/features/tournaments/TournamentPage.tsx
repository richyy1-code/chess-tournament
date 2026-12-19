import { RULES, formatTimeControl } from '@ct/shared-types';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { SignInButton } from '@clerk/react';
import { CalendarClock, ChevronDown, Hourglass, Plus, Check, Timer, Users } from 'lucide-react';
import { ApiError, api } from '../../lib/api.ts';
import { btn, btnPrimary } from '../../components/ui.ts';
import { SwapIcon, usePulse } from '../../components/motion.tsx';
import { useSession } from '../authentication/auth.tsx';
import { type ScheduleItem, type TournamentDetail } from './types.ts';
import { useTimeFormat } from './time.ts';
import { NextGame, Rounds, Standings } from './Progress.tsx';
import { LiveGames } from '../gameplay/LiveGames.tsx';
import { StatusChip } from './StatusChip.tsx';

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
    setT({ ...t, isRegistered: joining, registered: t.registered + (joining ? 1 : -1) });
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
  const full = t.registered >= t.maxParticipants;
  const schedule = showAll ? t.schedule : t.schedule.slice(0, 4);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <section className="min-w-0">
        <div className="card relative overflow-hidden p-6">
          <StatusChip status={t.status} />
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">{t.name}</h1>
          {t.description && <p className="mt-2 max-w-prose text-ink-soft">{t.description}</p>}
          <dl className="mt-5 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Stat icon={<CalendarClock className="size-3.5" />} label="Starts" value={fmt.dateTime(t.startsAt)} />
            <Stat icon={<Hourglass className="size-3.5" />} label="Entries close" value={fmt.dateTime(t.registrationClosesAt)} />
            <Stat icon={<Users className="size-3.5" />} label="Players" value={`${t.registered} / ${t.maxParticipants}`} />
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
        <LiveGames tournamentId={t.id} />
        <Standings t={t} />
        <Rounds t={t} />

        <div className="card mt-6 p-5">
          <h2 className="text-lg font-semibold">Schedule</h2>
          <ol className="mt-3 divide-y divide-line">
            {schedule.map((x, i) => (
              <li key={i} className="flex justify-between gap-4 py-2.5 text-sm">
                <span>{label(x)}</span>
                <span className="text-muted tabular-nums">{fmt.dateTime(x.startsAt)}</span>
              </li>
            ))}
          </ol>
          {t.schedule.length > 4 && (
            <button className="mt-2 flex items-center gap-1 text-sm font-medium text-accent hover:text-accent" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
              {showAll ? 'Show less' : `Show all ${t.schedule.length}`}
              <ChevronDown className={`size-4 transition-transform duration-300 ${showAll ? 'rotate-180' : ''}`} />
            </button>
          )}
        </div>
      </section>

      <aside className="card h-fit p-5 lg:sticky lg:top-24">
        <h2 className="flex items-center justify-between text-lg font-semibold">Players<span className="chip">{t.players.length}</span></h2>
        {t.players.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No one yet.</p>
        ) : (
          <ol className="stagger mt-3 space-y-1">
            {t.players.map((p, i) => (
              <li key={p.id} style={{ '--i': i } as React.CSSProperties} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-ink/[0.03]">
                <span className="grid size-7 place-items-center rounded-full bg-accent/15 text-accent text-xs font-semibold uppercase">{p.username[0]}</span>
                <Link className="hover:underline" to={`/players/${p.username}`}>{p.username}</Link>
              </li>
            ))}
          </ol>
        )}
      </aside>
    </div>
  );
}
