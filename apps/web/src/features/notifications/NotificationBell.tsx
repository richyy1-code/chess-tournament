import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { io, type Socket } from 'socket.io-client';
import { Bell, BellRing } from 'lucide-react';
import type { AppNotification, ClientToServerEvents, ServerToClientEvents } from '@ct/shared-types';
import { API_URL, api, errorText } from '../../lib/api.ts';
import { disablePush, enablePush, pushState, syncPush, type PushState } from './push.ts';
import { useSession } from '../authentication/auth.tsx';
import { useTimeFormat } from '../tournaments/time.ts';

/** Header bell: unread count, a list, live updates, and optional desktop alerts. */
export function NotificationBell() {
  const s = useSession();
  const fmt = useTimeFormat();
  const navigate = useNavigate();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [device, setDevice] = useState<PushState>('unsupported');
  const [deviceMsg, setDeviceMsg] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    api<{ unread: number; items: AppNotification[] }>('/api/me/notifications', { token: s.token })
      .then((r) => {
        setItems(r.items);
        setUnread(r.unread);
      })
      .catch(() => undefined);
  }, [s.token]);

  useEffect(() => {
    if (!s.signedIn) return;
    load();
    const sock: Socket<ServerToClientEvents, ClientToServerEvents> = io(API_URL || undefined, {
      auth: (cb) => void s.token().then((t) => cb({ token: t ?? '' })),
      transports: ['websocket', 'polling'],
    });
    sock.on('notify', (n) => {
      setItems((cur) => [n, ...cur.filter((x) => x.id !== n.id)].slice(0, 40));
      setUnread((u) => u + 1);
    });
    // Catch up after a reconnect.
    sock.on('connect', load);
    return () => {
      sock.disconnect();
    };
  }, [s.signedIn, s.token, load, navigate]);

  // Device notifications: current state, keep the server's link to this device fresh,
  // and open pages the service worker asks for (a tapped notification).
  useEffect(() => {
    if (!s.signedIn) return;
    void pushState().then(setDevice);
    void syncPush(s.token);
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'open' && typeof e.data.url === 'string') {
        const path = new URL(e.data.url).pathname.replace(import.meta.env.BASE_URL.replace(/\/$/, ''), '') || '/';
        navigate(path);
      }
    };
    navigator.serviceWorker?.addEventListener('message', onMsg);
    return () => navigator.serviceWorker?.removeEventListener('message', onMsg);
  }, [s.signedIn, s.token, navigate]);

  const toggleDevice = async () => {
    setDeviceMsg(null);
    try {
      if (device === 'on') setDevice(await disablePush(s.token));
      else {
        const r = await enablePush(s.token);
        if (r === 'on' || r === 'off' || r === 'denied') setDevice(r);
        else setDeviceMsg(r);
      }
    } catch (e) {
      setDeviceMsg(errorText(e));
    }
  };

  // Close on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    // pointerdown covers mouse, touch and pen alike (touch taps don't reliably send mousedown first).
    const onDown = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!s.signedIn) return null;

  const readAll = () => {
    if (!unread) return;
    setUnread(0);
    setItems((cur) => cur.map((x) => ({ ...x, read: true })));
    void api('/api/me/notifications/read', { method: 'POST', token: s.token, body: {} }).catch(() => undefined);
  };
  const openItem = (n: AppNotification) => {
    setOpen(false);
    if (!n.read) {
      setUnread((u) => Math.max(0, u - 1));
      setItems((cur) => cur.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      void api('/api/me/notifications/read', { method: 'POST', token: s.token, body: { ids: [n.id] } }).catch(() => undefined);
    }
    if (n.link) navigate(n.link);
  };

  return (
    <div ref={box} className="relative">
      <button
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="relative grid size-11 place-items-center rounded-full text-ink-soft transition hover:bg-ink/[0.06] hover:text-ink"
      >
        {unread ? <BellRing className="size-5" /> : <Bell className="size-5" />}
        {unread > 0 && (
          <span key={unread} className="pulse-confirm absolute right-1.5 top-1.5 grid min-w-4.5 place-items-center rounded-full bg-rose-700 px-1 text-[10px] font-bold leading-4.5 text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        // Phones: a full-width sheet under the header. Larger screens: a dropdown under the bell.
        <div role="dialog" aria-label="Notifications" className="reveal fixed inset-x-2 top-[calc(env(safe-area-inset-top)+3.75rem)] z-30 overflow-hidden rounded-xl border border-line bg-surface shadow-[0_18px_40px_-18px_rgb(30_27_23/0.45)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <p className="font-display text-lg font-semibold">Notifications</p>
            <button onClick={readAll} disabled={!unread} className="text-xs font-medium text-accent hover:underline disabled:opacity-40 disabled:no-underline">Mark all read</button>
          </div>
          <ul className="max-h-[min(24rem,calc(100dvh-12rem))] overflow-y-auto overscroll-contain">
            {items.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">Nothing yet. We'll tell you when your games are scheduled.</li>}
            {items.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => openItem(n)} className={`flex w-full touch-manipulation gap-3 px-4 py-3.5 text-left text-sm transition hover:bg-paper active:bg-paper ${n.read ? 'text-ink-soft' : 'text-ink'}`}>
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${n.read ? 'bg-transparent' : 'bg-accent'}`} aria-hidden />
                  <span className="min-w-0">
                    <span className={n.read ? '' : 'font-medium'}>{n.message}</span>
                    <span className="mt-0.5 block text-xs text-muted">{n.at ? `Starts ${fmt.dateTime(n.at)}` : fmt.dateTime(n.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <EmailRow token={s.token} />
          <DeviceRow state={device} message={deviceMsg} onToggle={() => void toggleDevice()} />
        </div>
      )}
    </div>
  );
}

type EmailState = { available: boolean; on: boolean; email: string | null };

/** Announcement and tournament-reminder emails on or off for this account (shown only when the server can send email). */
function EmailRow({ token }: { token: () => Promise<string | null> }) {
  const [st, setSt] = useState<EmailState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    api<EmailState>('/api/me/email', { token }).then(setSt).catch(() => undefined);
  }, [token]);
  if (!st?.available) return null;
  const toggle = async () => {
    setBusy(true);
    setMsg(null);
    try {
      setSt(await api<EmailState>('/api/me/email', { method: 'PUT', token, body: { on: !st.on } }));
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="border-t border-line px-4 py-3 text-xs text-ink-soft">
      <p>{st.on ? `Announcements and "tournament starts in 15 minutes" reminders are emailed to ${st.email}.` : 'Emails are off.'}</p>
      <button onClick={() => void toggle()} disabled={busy} className={`mt-2 h-9 rounded-lg px-3 text-xs font-semibold disabled:opacity-50 ${st.on ? 'border border-line bg-surface text-ink' : 'bg-accent text-paper'}`}>
        {st.on ? 'Turn off emails' : 'Turn on emails'}
      </button>
      {msg && <p role="alert" className="mt-2 text-rose-700">{msg}</p>}
    </div>
  );
}

/** The footer of the panel: turn notifications on this phone or computer on or off. */
function DeviceRow({ state, message, onToggle }: { state: PushState; message: string | null; onToggle: () => void }) {
  const text: Record<PushState, string> = {
    on: 'Notifications are on for this device.',
    off: 'Get notifications on this device, even when the site is closed.',
    denied: 'Notifications are blocked for this site. Allow them in your browser or phone settings.',
    'install-first': 'On iPhone and iPad: tap Share, then "Add to Home Screen", open the app from there and turn notifications on.',
    unsupported: "This browser can't show notifications.",
  };
  return (
    <div className="border-t border-line px-4 py-3 text-xs text-ink-soft">
      <p>{text[state]}</p>
      {(state === 'on' || state === 'off') && (
        <button onClick={onToggle} className={`mt-2 h-9 rounded-lg px-3 text-xs font-semibold ${state === 'on' ? 'border border-line bg-surface text-ink' : 'bg-accent text-paper'}`}>
          {state === 'on' ? 'Turn off on this device' : 'Turn on notifications'}
        </button>
      )}
      {message && <p role="alert" className="mt-2 text-rose-700">{message}</p>}
    </div>
  );
}
