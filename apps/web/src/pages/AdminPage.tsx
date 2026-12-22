import { formatTimeControl, sessionMinutesFor } from '@ct/shared-types';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, errorText } from '../lib/api.ts';
import { FairPlayAdmin } from '../features/fairplay/FairPlayAdmin.tsx';
import { UnsettledGames } from '../features/games/UnsettledGames.tsx';
import { AnnouncementForm } from '../features/notifications/AnnouncementForm.tsx';
import { btn, btnDanger, btnPrimary, input, label } from '../components/ui.ts';
import { StatusChip } from '../features/tournaments/StatusChip.tsx';
import { useSession } from '../features/authentication/auth.tsx';
import { type TournamentDetail, type TournamentSummary } from '../features/tournaments/types.ts';
import { useTimeFormat } from '../features/tournaments/time.ts';

type Action = 'open' | 'close' | 'cancel' | 'delete' | 'bring-forward';

/** Common time controls (minutes + increment). Custom covers the rest. */
const PRESETS: [number, number][] = [[3, 2], [5, 0], [10, 0], [10, 5], [15, 0], [15, 10], [30, 0]];
const ACTIONS: Record<string, Action[]> = {
  draft: ['open', 'cancel', 'delete'],
  registration_open: ['close', 'cancel', 'delete'],
  registration_closed: ['cancel', 'delete'],
  league: ['bring-forward', 'cancel'],
  knockout: ['bring-forward', 'cancel'],
  suspended: ['cancel'],
  completed: ['delete'],
  cancelled: ['delete'],
};
const ACTION_LABEL: Record<Action, string> = { open: 'Open registration', close: 'Close registration', cancel: 'Cancel…', delete: 'Delete…', 'bring-forward': 'Start next game in 5 min' };

/** Local datetime-local value an hour (or n hours) from now, rounded to the half hour. */
function inHours(n: number) {
  const d = new Date(Date.now() + n * 3600e3);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AdminPage() {
  const s = useSession();
  const fmt = useTimeFormat();
  const [list, setList] = useState<TournamentSummary[]>([]);
  const [form, setForm] = useState({ name: '', description: '', startsAt: inHours(48), registrationClosesAt: inHours(47), maxParticipants: 16, leagueRounds: '', minutes: 15, increment: 0 });
  const [customTc, setCustomTc] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; action: 'cancel' | 'delete' } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<TournamentSummary[]>('/api/admin/tournaments', { token: s.token }).then(setList).catch(() => setList([]));
  }, [s.token]);
  useEffect(() => {
    if (s.me?.role === 'admin') load();
  }, [s.me?.role, load]);

  if (s.me?.role !== 'admin') return <p className="py-16 text-center text-muted">Admins only.</p>;

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api('/api/admin/tournaments', {
        method: 'POST',
        token: s.token,
        body: {
          name: form.name,
          description: form.description || undefined,
          startsAt: new Date(form.startsAt).toISOString(),
          registrationClosesAt: new Date(form.registrationClosesAt).toISOString(),
          maxParticipants: Number(form.maxParticipants),
          leagueRounds: form.leagueRounds ? Number(form.leagueRounds) : undefined,
          timeControl: { minutes: Number(form.minutes), increment: Number(form.increment) },
        },
      });
      setMsg({ ok: true, text: 'Tournament created as a draft. Open registration when it is ready.' });
      setForm((f) => ({ ...f, name: '', description: '' }));
      load();
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  async function run(id: string, action: Action) {
    setBusy(true);
    setMsg(null);
    try {
      if (action === 'delete') {
        await api(`/api/admin/tournaments/${id}`, { method: 'DELETE', token: s.token, body: {} });
        setConfirm(null);
        setList((xs) => xs.filter((x) => x.id !== id));
        setMsg({ ok: true, text: 'Tournament deleted.' });
        return;
      }
      const res = await api<{ canStart?: boolean; participants?: number; minutes?: number; nextStartsAt?: string }>(`/api/admin/tournaments/${id}/${action}`, { method: 'POST', token: s.token, body: {} });
      setConfirm(null);
      setMsg({
        ok: res.canStart !== false,
        text: action === 'close'
          ? res.canStart ? `Registration closed with ${res.participants} players.` : `Registration closed with ${res.participants} players. At least 4 are needed to begin.`
          : action === 'bring-forward' && res.nextStartsAt
            ? `Moved up by ${res.minutes} minutes. The next game starts at ${fmt.time(res.nextStartsAt)}, and later games keep their spacing.`
            : 'Done.',
      });
      load();
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
      <div className="flex flex-col gap-6">
      <form onSubmit={create} className="card flex flex-col gap-4 p-5">
        <h2 className="text-xl font-semibold tracking-tight">New tournament</h2>
        <label className={label}><span>Name</span>
          <input id="t-name" className={input} required minLength={3} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className={label}><span>Description</span>
          <textarea id="t-desc" className={input} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </label>
        <label className={label}><span>Starts</span>
          <input id="t-start" type="datetime-local" className={input} required value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
        </label>
        <label className={label}><span>Registration closes</span>
          <input id="t-close" type="datetime-local" className={input} required value={form.registrationClosesAt} onChange={(e) => setForm({ ...form, registrationClosesAt: e.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className={label}><span>Max players</span>
            <NumberInput id="t-max" min={4} max={1024} className={input} value={form.maxParticipants} onValue={(n) => setForm((f) => ({ ...f, maxParticipants: n }))} />
          </label>
          <label className={label}><span>League rounds</span>
            <input id="t-rounds" type="number" min={1} max={12} placeholder="Auto" className={input} value={form.leagueRounds} onChange={(e) => setForm({ ...form, leagueRounds: e.target.value })} />
          </label>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-sm font-medium text-ink-soft">Time control</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Time control">
            {PRESETS.map(([m, inc]) => {
              const on = !customTc && form.minutes === m && form.increment === inc;
              return (
                <button key={`${m}+${inc}`} type="button" role="radio" aria-checked={on}
                  onClick={() => { setCustomTc(false); setForm({ ...form, minutes: m, increment: inc }); }}
                  className={`h-10 min-w-16 rounded-lg border px-3 text-sm font-semibold tabular-nums transition ${on ? 'border-accent bg-accent text-paper' : 'border-line bg-surface text-ink hover:border-ink/25'}`}>
                  {m}+{inc}
                </button>
              );
            })}
            <button type="button" role="radio" aria-checked={customTc} onClick={() => setCustomTc(true)}
              className={`h-10 rounded-lg border px-3 text-sm font-semibold transition ${customTc ? 'border-accent bg-accent text-paper' : 'border-line bg-surface text-ink hover:border-ink/25'}`}>
              Custom
            </button>
          </div>
          {customTc && (
            <div className="reveal grid grid-cols-2 gap-3">
              <label className={label}><span>Minutes each</span>
                <NumberInput id="t-minutes" min={1} max={90} step={0.5} className={input} value={form.minutes} onValue={(n) => setForm((f) => ({ ...f, minutes: n }))} />
              </label>
              <label className={label}><span>Increment (seconds)</span>
                <NumberInput id="t-inc" min={0} max={60} className={input} value={form.increment} onValue={(n) => setForm((f) => ({ ...f, increment: n }))} />
              </label>
            </div>
          )}
          <p className="text-xs text-muted">
            {form.minutes}+{form.increment}: each round gets a {sessionMinutesFor({ white: form.minutes * 60, black: form.minutes * 60, increment: form.increment })}-minute slot. Games are 1 minute apart, with a 10-minute break before the knockout, and start early when the previous one ends early.
          </p>
        </fieldset>
        <button className={btnPrimary} disabled={busy}>Create draft</button>
        {msg && <p role="status" className={msg.ok ? 'text-emerald-700' : 'text-rose-700'}>{msg.text}</p>}
      </form>
      <AnnouncementForm />
      </div>

      <section>
        <h1 className="text-4xl font-semibold tracking-tight">Admin</h1>
        <ul className="stagger mt-6 grid gap-3">
          {list.map((t, i) => (
            <li key={t.id} style={{ '--i': i } as React.CSSProperties} className="card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link to={`/tournaments/${t.id}`} className="font-semibold hover:text-accent">{t.name}</Link>
                <StatusChip status={t.status} />
              </div>
              <p className="mt-1 text-sm text-muted">{t.registered}/{t.maxParticipants} players · {t.timeControl ? `${formatTimeControl(t.timeControl)} · ` : ''}{fmt.dateTime(t.startsAt)}</p>
              <Registrants id={t.id} count={t.registered ?? 0} />
              {ACTIONS[t.status] && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {ACTIONS[t.status].map((a) => (
                    <button key={a} className={a === 'cancel' || a === 'delete' ? btnDanger : btnPrimary} disabled={busy}
                      onClick={() => (a === 'delete' || a === 'cancel' ? setConfirm({ id: t.id, action: a }) : run(t.id, a))}>{ACTION_LABEL[a]}</button>
                  ))}
                </div>
              )}
              {confirm?.id === t.id && (
                <div role="alert" className="reveal mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3">
                  <p className="mr-auto text-sm text-rose-800">
                    {confirm.action === 'delete'
                      ? <>Delete “{t.name}” for good? Its games, results and registrations go too. This can’t be undone.</>
                      : <>Cancel “{t.name}”? Games not yet played are called off, live games stop, and players’ calendar holds are freed. This can’t be undone.</>}
                  </p>
                  <button className={btnDanger} disabled={busy} onClick={() => run(t.id, confirm.action)}>
                    {confirm.action === 'delete' ? 'Delete permanently' : 'Cancel tournament'}
                  </button>
                  <button className={btn} disabled={busy} onClick={() => setConfirm(null)}>Keep it</button>
                </div>
              )}
            </li>
          ))}
          {list.length === 0 && <li className="text-muted">None yet.</li>}
        </ul>
        <UnsettledGames />
        <FairPlayAdmin />
      </section>
    </div>
  );
}

/**
 * A number box that can be cleared while typing. Keeping the number itself
 * in the input made an emptied box show 0, which then stayed in front of
 * whatever was typed next ("087").
 */
function NumberInput({ value, onValue, ...props }: { value: number; onValue: (n: number) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    // Follow outside changes (a preset picked), but not our own edits.
    setText((t) => (t !== '' && Number(t) === value ? t : String(value)));
  }, [value]);
  return (
    <input
      {...props}
      type="number"
      inputMode="decimal"
      required
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        if (e.target.value !== '' && Number.isFinite(Number(e.target.value))) onValue(Number(e.target.value));
      }}
    />
  );
}

/** Who entered a tournament. Only admins see this (players see neither names nor numbers). */
function Registrants({ id, count }: { id: string; count: number }) {
  const s = useSession();
  const [open, setOpen] = useState(false);
  const [players, setPlayers] = useState<TournamentDetail['players'] | null>(null);
  useEffect(() => {
    if (!open || !s.token) return;
    api<TournamentDetail>(`/api/tournaments/${id}`, { token: s.token }).then((t) => setPlayers(t.players)).catch(() => setPlayers([]));
  }, [open, id, s.token]);
  if (!count) return null;
  return (
    <div className="mt-2 text-sm">
      <button type="button" className="text-accent hover:underline" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? 'Hide players' : `Show ${count} registered`}
      </button>
      {open && (players === null ? <p className="mt-2 text-muted">Loading…</p> : (
        <ol className="mt-2 grid list-decimal gap-x-6 gap-y-1 pl-5 sm:grid-cols-2">
          {players.map((p) => <li key={p.id}><Link className="hover:underline" to={`/players/${p.username}`}>{p.username}</Link></li>)}
        </ol>
      ))}
    </div>
  );
}
