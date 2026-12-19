import { useEffect, useState, type FormEvent } from 'react';
import { Gavel, Send, ShieldCheck } from 'lucide-react';
import { api, errorText } from '../../lib/api.ts';
import { btnPrimary, input, label } from '../../components/ui.ts';
import { usePulse } from '../../components/motion.tsx';
import { useSession } from '../authentication/auth.tsx';
import type { Appeal, MyReport } from './types.ts';

/**
 * Fair-play decisions about the signed-in player. Shown only when there is
 * one; open investigations are never shown.
 */
export function MyFairPlay() {
  const s = useSession();
  const [list, setList] = useState<MyReport[]>([]);
  useEffect(() => {
    api<MyReport[]>('/api/me/fair-play', { token: s.token }).then(setList).catch(() => setList([]));
  }, [s.token]);
  if (!list.length) return null;

  return (
    <section aria-labelledby="my-fp" className="mx-auto mt-6 flex max-w-lg flex-col gap-3">
      <h2 id="my-fp" className="text-lg font-semibold tracking-tight">Fair-play decisions</h2>
      {list.map((r) => (
        <Decision key={r.id} report={r} onAppeal={(a) => setList((xs) => xs.map((x) => (x.id === r.id ? { ...x, appeal: a } : x)))} />
      ))}
    </section>
  );
}

function Decision({ report: r, onAppeal }: { report: MyReport; onAppeal: (a: Appeal) => void }) {
  const s = useSession();
  const [statement, setStatement] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pulse = usePulse();
  const upheld = r.status === 'upheld';

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const a = await api<Appeal>(`/api/me/fair-play/${r.id}/appeal`, { method: 'POST', token: s.token, body: { statement: statement.trim() } });
      onAppeal(a);
      pulse.pulse();
    } catch (e2) {
      setErr(errorText(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article key={pulse.key} className={`card p-5 ${pulse.className}`}>
      <div className="flex items-center gap-3">
        {upheld ? <Gavel className="size-5 text-rose-300" aria-hidden /> : <ShieldCheck className="size-5 text-emerald-300" aria-hidden />}
        <p className="font-semibold">{r.tournamentName}</p>
        <span className={`chip ml-auto ${upheld ? 'border-rose-400/30 bg-rose-400/10 text-rose-200' : 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200'}`}>
          {upheld ? 'Disqualified' : 'Cleared'}
        </span>
      </div>
      {r.decisionReason && <p className="mt-2 text-sm text-zinc-300">{r.decisionReason}</p>}

      {r.appeal ? (
        <div className="mt-3 rounded-xl border border-white/10 bg-white/5 p-3 text-sm">
          <p className="text-zinc-400">Your appeal</p>
          <p className="mt-1 text-zinc-200">{r.appeal.statement}</p>
          <p className="mt-2 text-zinc-400">{r.appeal.decision ? `Decision: ${r.appeal.decision}` : 'Waiting for an admin to review it.'}</p>
        </div>
      ) : upheld && (
        <form onSubmit={send} className="mt-3 flex flex-col gap-3">
          <label className={label}>
            <span>Appeal this decision (once)</span>
            <textarea className={input} rows={3} minLength={20} maxLength={2000} required value={statement} onChange={(e) => setStatement(e.target.value)} placeholder="Explain what happened in your own words." />
          </label>
          <button className={`${btnPrimary} self-start`} disabled={busy || statement.trim().length < 20}><Send className="size-4" aria-hidden /> Send appeal</button>
          {err && <p role="alert" className="text-sm text-rose-300">{err}</p>}
        </form>
      )}
    </article>
  );
}
