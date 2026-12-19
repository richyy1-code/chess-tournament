import { Link } from 'react-router';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api } from '../../lib/api.ts';
import { useSession, type Me } from '../authentication/auth.tsx';
import { btnPrimary, input, label } from '../../components/ui.ts';
import { SwapIcon, usePulse } from '../../components/motion.tsx';
import { Check, Save } from 'lucide-react';
import { MyFairPlay } from '../fairplay/MyFairPlay.tsx';

const zones = Intl.supportedValuesOf?.('timeZone') ?? ['UTC'];

export function ProfilePage() {
  const s = useSession();
  const [form, setForm] = useState({ username: '', bio: '', timeZone: 'UTC' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const pulse = usePulse();

  useEffect(() => {
    if (s.me) setForm({ username: s.me.username, bio: s.me.bio ?? '', timeZone: s.me.timeZone });
  }, [s.me]);

  if (!s.enabled) return <p className="py-16 text-center text-muted">Sign-in isn't set up on this site yet.</p>;
  if (!s.signedIn) return <p className="py-16 text-center text-muted">Sign in to see your profile.</p>;
  if (!s.me) return <p className="py-16 text-center text-muted">Loading…</p>;

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const me = await api<Me>('/api/me/profile', {
        method: 'PATCH',
        token: s.token,
        body: { username: form.username, bio: form.bio || null, timeZone: form.timeZone },
      });
      s.setMe(me);
      setMsg({ ok: true, text: 'Saved.' });
      pulse.pulse();
    } catch (err) {
      const text =
        err instanceof ApiError && err.status === 409 ? 'That username is taken.'
        : err instanceof ApiError && err.status === 400 ? 'Usernames are 3 to 24 letters, numbers or underscores.'
        : 'Could not save. Try again.';
      setMsg({ ok: false, text });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    <form onSubmit={save} className="card mx-auto flex max-w-lg flex-col gap-5 p-6">
      <div className="flex items-center gap-4">
        <span className="grid size-14 place-items-center rounded-full bg-accent font-display text-2xl font-semibold uppercase text-paper">{s.me.username[0]}</span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{s.me.username}</h1>
          <p className="text-sm text-muted">{s.me.email}</p>
          <Link to={`/players/${s.me.username}`} className="text-sm text-accent hover:underline">Your stats and games</Link>
        </div>
      </div>
      {s.me.role === 'admin' && <span className="chip self-start border-accent/40 bg-accent/10 text-accent">Admin</span>}
      <label className={label}>
        <span>Username</span>
        <input id="username" className={input} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
      </label>
      <label className={label}>
        <span>Bio</span>
        <textarea id="bio" className={input} rows={3} maxLength={500} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} />
      </label>
      <label className={label}>
        <span>Time zone</span>
        <select id="timeZone" className={input} value={form.timeZone} onChange={(e) => setForm({ ...form, timeZone: e.target.value })}>
          {zones.map((z) => <option key={z}>{z}</option>)}
        </select>
      </label>
      <div className="flex items-center gap-3">
        <button key={pulse.key} disabled={saving} className={`${btnPrimary} ${pulse.className}`}>
          <SwapIcon on={msg?.ok === true} a={<Save className="size-4" />} b={<Check className="size-4" />} />
          {saving ? 'Saving…' : 'Save'}
        </button>
        {msg && <span role="status" className={msg.ok ? 'text-emerald-700' : 'text-rose-700'}>{msg.text}</span>}
      </div>
    </form>
    <MyFairPlay />
    </>
  );
}
