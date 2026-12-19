import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api } from '../../lib/api.ts';
import { useSession, type Me } from '../authentication/auth.tsx';

const zones = Intl.supportedValuesOf?.('timeZone') ?? ['UTC'];
const input = 'w-full rounded-md border border-stone-600 bg-stone-800 px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-amber-400';

export function ProfilePage() {
  const s = useSession();
  const [form, setForm] = useState({ username: '', bio: '', timeZone: 'UTC' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (s.me) setForm({ username: s.me.username, bio: s.me.bio ?? '', timeZone: s.me.timeZone });
  }, [s.me]);

  if (!s.enabled) return <p className="py-8 text-stone-400">Sign-in isn't set up on this site yet.</p>;
  if (!s.signedIn) return <p className="py-8 text-stone-400">Sign in to see your profile.</p>;
  if (!s.me) return <p className="py-8 text-stone-400">Loading…</p>;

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
    } catch (err) {
      const text =
        err instanceof ApiError && err.status === 409 ? 'That username is taken.'
        : err instanceof ApiError && err.status === 400 ? 'Check the highlighted fields: usernames are 3 to 24 letters, numbers or underscores.'
        : 'Could not save. Try again.';
      setMsg({ ok: false, text });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="mx-auto flex max-w-lg flex-col gap-4 py-8">
      <h2 className="text-2xl font-semibold">Your profile</h2>
      <p className="text-sm text-stone-400">
        {s.me.email} · Rating {s.me.rating} · {s.me.role === 'admin' ? 'Administrator' : 'Player'}
      </p>
      <label className="flex flex-col gap-1">
        <span className="text-sm">Username</span>
        <input id="username" className={input} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm">Bio</span>
        <textarea id="bio" className={input} rows={3} maxLength={500} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm">Time zone (tournament times are shown in this zone)</span>
        <select id="timeZone" className={input} value={form.timeZone} onChange={(e) => setForm({ ...form, timeZone: e.target.value })}>
          {zones.map((z) => <option key={z}>{z}</option>)}
        </select>
      </label>
      <div className="flex items-center gap-3">
        <button disabled={saving} className="rounded-md bg-amber-500 px-4 py-2 font-semibold text-stone-900 hover:bg-amber-400 disabled:opacity-50">
          {saving ? 'Saving…' : 'Save'}
        </button>
        {msg && <span role="status" className={msg.ok ? 'text-emerald-400' : 'text-red-400'}>{msg.text}</span>}
      </div>
    </form>
  );
}
