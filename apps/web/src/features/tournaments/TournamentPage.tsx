import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { SignInButton } from '@clerk/react';
import { ApiError, api } from '../../lib/api.ts';
import { btn, btnPrimary } from '../../components/ui.ts';
import { useSession } from '../authentication/auth.tsx';
import { STATUS_LABEL, type ScheduleItem, type TournamentDetail } from './types.ts';
import { useTimeFormat } from './time.ts';
import { NextGame, Rounds, Standings } from './Progress.tsx';

interface Conflict { tournament: string; existing: { start: string; end: string } }

function label(s: ScheduleItem) {
  if (s.type === 'league') return `League round ${s.round}`;
  return s.slot === 4 ? `Knockout round ${s.round}, Armageddon reserve` : `Knockout round ${s.round}, game ${s.slot}`;
}

export function TournamentPage() {
  const { id } = useParams();
  const s = useSession();
  const fmt = useTimeFormat();
  const [t, setT] = useState<TournamentDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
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
    setBusy(true);
    setMsg(null);
    try {
      await api(`/api/tournaments/${id}/registration`, { method, token: s.token });
      setMsg({ ok: true, text: method === 'POST' ? "You're registered." : 'You have withdrawn.' });
      load();
    } catch (e) {
      const body = e instanceof ApiError ? (e.body as { message?: string; details?: { conflicts?: Conflict[] } }) : null;
      setMsg({ ok: false, text: body?.message ?? 'Something went wrong. Try again.', conflicts: body?.details?.conflicts });
    } finally {
      setBusy(false);
    }
  }

  if (missing) return <p className="py-8 text-stone-400">Tournament not found.</p>;
  if (!t) return <p className="py-8 text-stone-400">Loading…</p>;
  const open = t.status === 'registration_open';

  return (
    <div className="grid gap-8 py-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <section>
        <p className="text-sm text-amber-300">{STATUS_LABEL[t.status]}</p>
        <h2 className="text-3xl font-semibold">{t.name}</h2>
        {t.description && <p className="mt-2 max-w-prose text-stone-300">{t.description}</p>}
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-stone-400">Starts</dt><dd>{fmt.dateTime(t.startsAt)}</dd></div>
          <div><dt className="text-stone-400">Registration closes</dt><dd>{fmt.dateTime(t.registrationClosesAt)}</dd></div>
          <div><dt className="text-stone-400">Players</dt><dd>{t.registered} / {t.maxParticipants}</dd></div>
          <div><dt className="text-stone-400">Format</dt><dd>15+0, Swiss then knockout</dd></div>
        </dl>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          {open && !s.enabled && <p className="text-sm text-stone-400">Sign-in isn't set up on this site yet.</p>}
          {open && s.enabled && !s.signedIn && (
            <SignInButton mode="modal"><button className={btnPrimary}>Sign in to register</button></SignInButton>
          )}
          {open && s.signedIn && !t.isRegistered && (
            <button className={btnPrimary} disabled={busy || t.registered >= t.maxParticipants} onClick={() => act('POST')}>
              {t.registered >= t.maxParticipants ? 'Full' : 'Register'}
            </button>
          )}
          {open && s.signedIn && t.isRegistered && <button className={btn} disabled={busy} onClick={() => act('DELETE')}>Withdraw</button>}
          {msg && <p role="status" className={msg.ok ? 'text-emerald-400' : 'text-red-400'}>{msg.text}</p>}
        </div>
        {msg?.conflicts && (
          <ul className="mt-2 text-sm text-stone-300">
            {msg.conflicts.map((c, i) => (
              <li key={i}>{c.tournament}: {fmt.dateTime(c.existing.start)} to {fmt.time(c.existing.end)} (sessions need 10 minutes between them)</li>
            ))}
          </ul>
        )}

        <NextGame t={t} meId={s.me?.id} />
        <Standings t={t} />
        <Rounds t={t} />

        <h3 className="mt-8 text-lg font-semibold">Schedule</h3>
        <p className="text-sm text-stone-400">
          {t.status === 'draft' || open ? 'Provisional: rounds are trimmed to the final field size when registration closes. ' : ''}
          Times in {fmt.zone}.
        </p>
        <ol className="mt-3 divide-y divide-stone-800 rounded-lg bg-stone-800/60">
          {t.schedule.map((x, i) => (
            <li key={i} className="flex justify-between gap-4 px-4 py-2 text-sm">
              <span>{label(x)}</span>
              <span className="text-stone-300 tabular-nums">{fmt.dateTime(x.startsAt)} to {fmt.time(x.endsAt)}</span>
            </li>
          ))}
        </ol>
      </section>
      <aside>
        <h3 className="text-lg font-semibold">Players ({t.players.length})</h3>
        {t.players.length === 0 ? (
          <p className="mt-2 text-sm text-stone-400">No one has registered yet.</p>
        ) : (
          <ol className="mt-2 list-decimal pl-6 text-sm">{t.players.map((p) => <li key={p.id}>{p.username}</li>)}</ol>
        )}
      </aside>
    </div>
  );
}
