import { Link } from 'react-router';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import { CHAT_MAX_LENGTH, type ChatMessage, type ChatRole, type Color } from '@ct/shared-types';
import { input } from '../../components/ui.ts';

const ROLE: Record<ChatRole, { label: string; cls: string }> = {
  white: { label: 'White', cls: 'border-line bg-surface text-ink' },
  black: { label: 'Black', cls: 'border-ink bg-ink text-paper' },
  spectator: { label: 'Spectator', cls: 'border-line bg-paper text-muted' },
  admin: { label: 'Admin', cls: 'border-accent/40 bg-accent/10 text-accent' },
};

/** Game chat. Players and spectators all see every message; admins review it afterwards. */
export function ChatPanel({ messages, onSend, color, live, signedIn, meId }: {
  messages: ChatMessage[];
  onSend: (text: string) => Promise<{ ok: boolean; message?: unknown; error?: string }>;
  color: Color | null;
  live: boolean;
  signedIn: boolean;
  meId?: string;
}) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLOListElement>(null);

  // Stick to the newest message.
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setSending(true);
    setErr(null);
    setText('');
    const r = await onSend(t);
    setSending(false);
    if (!r.ok) {
      setText(t);
      const m = (r as { message?: string }).message;
      setErr(typeof m === 'string' ? m : 'Not sent');
    }
  }

  return (
    <section aria-labelledby="chat-title" className="card flex flex-col">
      <h2 id="chat-title" className="flex items-center gap-2 border-b border-line px-4 py-3 font-sans text-sm font-semibold">
        <MessageSquare className="size-4 text-accent" aria-hidden /> Chat
      </h2>
      <ol ref={list} aria-live="polite" className="flex max-h-72 min-h-28 flex-col gap-2 overflow-y-auto px-4 py-3 text-sm">
        {messages.length === 0 && <li className="text-muted">No messages yet.</li>}
        {messages.map((m) => (
          <li key={m.id} className={m.userId === meId ? 'text-ink' : 'text-ink-soft'}>
            <Link to={`/players/${m.username}`} className="font-semibold text-ink hover:underline">{m.username}</Link>
            <span className={`ml-1.5 rounded border px-1 py-px align-middle text-[10px] font-semibold uppercase tracking-wide ${ROLE[m.role].cls}`}>{ROLE[m.role].label}</span>
            <span className="ml-1.5 break-words">{m.text}</span>
          </li>
        ))}
      </ol>
      {signedIn ? (
        <form onSubmit={send} className="border-t border-line p-3">
          <div className="flex gap-2">
            <input aria-label="Message" className={`${input} py-2`} maxLength={CHAT_MAX_LENGTH} value={text} onChange={(e) => setText(e.target.value)} placeholder="Say something…" />
            <button aria-label="Send" disabled={sending || !text.trim()} className="grid size-11 shrink-0 place-items-center rounded-lg bg-accent text-paper transition hover:bg-accent-strong disabled:opacity-40">
              <Send className="size-4" />
            </button>
          </div>
          {err && <p role="alert" className="mt-1.5 text-xs text-rose-700">{err}</p>}
          {live && color && <p className="mt-1.5 text-xs text-muted">Spectators' messages show up here after the game, so no one can pass you hints.</p>}
          {live && !color && <p className="mt-1.5 text-xs text-muted">The players can see your messages. No hints: admins review game chats.</p>}
        </form>
      ) : (
        <p className="border-t border-line p-3 text-xs text-muted">Sign in to chat.</p>
      )}
    </section>
  );
}
