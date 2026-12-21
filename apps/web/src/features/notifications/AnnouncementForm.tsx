import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorText } from '../../lib/api.ts';
import { btn, btnPrimary, input, label } from '../../components/ui.ts';
import { useSession } from '../authentication/auth.tsx';

interface Info { available: boolean; recipients: number; remainingToday: number }
interface Result { sent: number; failed: number; overLimit: number }

/**
 * Admins write an announcement and email it to every player who hasn't
 * turned email off. The only automatic email is the hour-before-start
 * tournament reminder.
 */
export function AnnouncementForm() {
  const s = useSession();
  const [info, setInfo] = useState<Info | null>(null);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    api<Info>('/api/admin/announcements', { token: s.token }).then(setInfo).catch(() => setInfo(null));
  }, [s.token]);
  useEffect(load, [load]);

  if (!info) return null;

  const send = async (test: boolean) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<Result>('/api/admin/announcements', { method: 'POST', token: s.token, body: { subject, message, test } });
      const parts = [test ? `Test sent to you (${r.sent}).` : `Sent to ${r.sent} player${r.sent === 1 ? '' : 's'}.`];
      if (r.failed) parts.push(`${r.failed} failed (see the server logs).`);
      if (r.overLimit) parts.push(`${r.overLimit} not sent: today's email limit is reached. Send again tomorrow to reach them.`);
      setMsg({ ok: !r.failed && !r.overLimit, text: parts.join(' ') });
      if (!test) {
        setSubject('');
        setMessage('');
      }
      setConfirming(false);
      load();
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  const ready = subject.trim().length >= 3 && message.trim().length >= 10;

  return (
    <section className="card p-5">
      <h2 className="font-display text-2xl font-semibold">Email announcement</h2>
      {!info.available ? (
        <p className="mt-2 text-sm text-muted">Email isn't set up on the server yet. Add BREVO_API_KEY and EMAIL_FROM to chess-api on Render.</p>
      ) : (
        <form className="mt-3 grid gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); setConfirming(true); }}>
          <p className="text-sm text-muted">
            Goes to {info.recipients} player{info.recipients === 1 ? '' : 's'} who haven't turned email off. {info.remainingToday} emails left today.
          </p>
          <label className={label}><span>Subject</span>
            <input className={input} maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Turn on notifications so you never miss a game" />
          </label>
          <label className={label}><span>Message</span>
            <textarea className={`${input} min-h-40 py-2`} maxLength={5000} value={message} onChange={(e) => setMessage(e.target.value)}
              placeholder={'Leave a blank line between paragraphs.'} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} disabled={busy || !ready} onClick={() => void send(true)}>Send me a test</button>
            <button className={btnPrimary} disabled={busy || !ready || !info.recipients}>Send to all players…</button>
          </div>
          {confirming && (
            <div role="alert" className="reveal flex flex-wrap items-center gap-2 rounded-lg border border-line bg-paper p-3">
              <p className="mr-auto text-sm">Email “{subject.trim()}” to {Math.min(info.recipients, info.remainingToday)} player{info.recipients === 1 ? '' : 's'} now? Emails can't be recalled.</p>
              <button type="button" className={btnPrimary} disabled={busy} onClick={() => void send(false)}>Send now</button>
              <button type="button" className={btn} disabled={busy} onClick={() => setConfirming(false)}>Not yet</button>
            </div>
          )}
          {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}
        </form>
      )}
    </section>
  );
}
