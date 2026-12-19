import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError, api } from '../lib/api.ts';
import { btn, btnPrimary, input } from '../components/ui.ts';
import { useSession } from '../features/authentication/auth.tsx';
import { STATUS_LABEL, type TournamentSummary } from '../features/tournaments/types.ts';
import { useTimeFormat } from '../features/tournaments/time.ts';

type Action = 'open' | 'close' | 'cancel';
const ACTIONS: Record<string, Action[]> = {
  draft: ['open', 'cancel'],
  registration_open: ['close', 'cancel'],
  registration_closed: ['cancel'],
  league: ['cancel'],
  knockout: ['cancel'],
  suspended: ['cancel'],
};
const ACTION_LABEL: Record<Action, string> = { open: 'Open registration', close: 'Close registration', cancel: 'Cancel' };

function errorText(e: unknown) {
  if (e instanceof ApiError) {
    const b = e.body as { message?: string; details?: { path?: string[]; message?: string }[] } | null;
    if (Array.isArray(b?.details) && b.details[0]?.message) return `${b.details[0].path?.join('.') ?? ''} ${b.details[0].message}`.trim();
    return b?.message ?? `Request failed (${e.status})`;
  }
  return 'Request failed';
}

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
  const [form, setForm] = useState({ name: '', description: '', startsAt: inHours(48), registrationClosesAt: inHours(47), maxParticipants: 16, leagueRounds: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [friendly, setFriendly] = useState({ white: '', black: '', minutes: 15, reason: '' });
  const navigate = useNavigate();

  const load = useCallback(() => {
    api<TournamentSummary[]>('/api/admin/tournaments', { token: s.token }).then(setList).catch(() => setList([]));
  }, [s.token]);
  useEffect(() => {
    if (s.me?.role === 'admin') load();
  }, [s.me?.role, load]);

  if (s.me?.role !== 'admin') return <p className="py-8 text-stone-400">Administrators only.</p>;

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
    const r = reason[id]?.trim() ?? '';
    if (r.length < 3) {
      setMsg({ ok: false, text: 'Add a reason (at least 3 characters) for the audit log first.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await api<{ canStart?: boolean; participants?: number }>(`/api/admin/tournaments/${id}/${action}`, { method: 'POST', token: s.token, body: { reason: r } });
      setMsg({
        ok: res.canStart !== false,
        text: action === 'close'
          ? res.canStart ? `Registration closed with ${res.participants} players.` : `Registration closed with ${res.participants} players. At least 4 are needed to begin.`
          : 'Done.',
      });
      setReason((x) => ({ ...x, [id]: '' }));
      load();
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  async function startFriendly(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const v = await api<{ id: string }>('/api/admin/games', { method: 'POST', token: s.token, body: friendly });
      navigate(`/games/${v.id}`);
    } catch (err) {
      setMsg({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-10 py-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="flex flex-col gap-10">
      <form onSubmit={create} className="flex flex-col gap-3">
        <h2 className="text-2xl font-semibold">New tournament</h2>
        <label className="flex flex-col gap-1"><span className="text-sm">Name</span>
          <input id="t-name" className={input} required minLength={3} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1"><span className="text-sm">Description</span>
          <textarea id="t-desc" className={input} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1"><span className="text-sm">Starts (your local time)</span>
          <input id="t-start" type="datetime-local" className={input} required value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1"><span className="text-sm">Registration closes</span>
          <input id="t-close" type="datetime-local" className={input} required value={form.registrationClosesAt} onChange={(e) => setForm({ ...form, registrationClosesAt: e.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1"><span className="text-sm">Max players</span>
            <input id="t-max" type="number" min={4} max={1024} className={input} value={form.maxParticipants} onChange={(e) => setForm({ ...form, maxParticipants: Number(e.target.value) })} />
          </label>
          <label className="flex flex-col gap-1"><span className="text-sm">League rounds</span>
            <input id="t-rounds" type="number" min={1} max={12} placeholder="Auto" className={input} value={form.leagueRounds} onChange={(e) => setForm({ ...form, leagueRounds: e.target.value })} />
          </label>
        </div>
        <button className={btnPrimary} disabled={busy}>Create draft</button>
        {msg && <p role="status" className={msg.ok ? 'text-emerald-400' : 'text-red-400'}>{msg.text}</p>}
      </form>
      <form onSubmit={startFriendly} className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">Start a test game</h2>
        <p className="text-sm text-stone-400">Starts a game right away between two players who have signed in before. Tournament games will start on schedule once the scheduler is built.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1"><span className="text-sm">White (username)</span>
            <input id="f-white" className={input} required value={friendly.white} onChange={(e) => setFriendly({ ...friendly, white: e.target.value.trim() })} />
          </label>
          <label className="flex flex-col gap-1"><span className="text-sm">Black (username)</span>
            <input id="f-black" className={input} required value={friendly.black} onChange={(e) => setFriendly({ ...friendly, black: e.target.value.trim() })} />
          </label>
        </div>
        <label className="flex flex-col gap-1"><span className="text-sm">Minutes per side</span>
          <input id="f-min" type="number" min={1} max={60} className={input} value={friendly.minutes} onChange={(e) => setFriendly({ ...friendly, minutes: Number(e.target.value) })} />
        </label>
        <label className="flex flex-col gap-1"><span className="text-sm">Reason</span>
          <input id="f-reason" className={input} required minLength={3} value={friendly.reason} onChange={(e) => setFriendly({ ...friendly, reason: e.target.value })} />
        </label>
        <button className={btnPrimary} disabled={busy}>Start game</button>
      </form>
      </div>

      <section>
        <h2 className="text-2xl font-semibold">All tournaments</h2>
        <p className="text-sm text-stone-400">Every action needs a reason, which is saved in the audit log.</p>
        <ul className="mt-4 grid gap-3">
          {list.map((t) => (
            <li key={t.id} className="rounded-lg bg-stone-800 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link to={`/tournaments/${t.id}`} className="font-semibold hover:underline">{t.name}</Link>
                <span className="text-sm text-stone-300">{STATUS_LABEL[t.status]} · {t.registered}/{t.maxParticipants} · {fmt.dateTime(t.startsAt)}</span>
              </div>
              {ACTIONS[t.status] && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <input
                    aria-label={`Reason for ${t.name}`}
                    placeholder="Reason"
                    className={`${input} max-w-xs flex-1`}
                    value={reason[t.id] ?? ''}
                    onChange={(e) => setReason((x) => ({ ...x, [t.id]: e.target.value }))}
                  />
                  {ACTIONS[t.status].map((a) => (
                    <button key={a} className={a === 'cancel' ? btn : btnPrimary} disabled={busy} onClick={() => run(t.id, a)}>{ACTION_LABEL[a]}</button>
                  ))}
                </div>
              )}
            </li>
          ))}
          {list.length === 0 && <li className="text-stone-400">None yet.</li>}
        </ul>
      </section>
    </div>
  );
}
