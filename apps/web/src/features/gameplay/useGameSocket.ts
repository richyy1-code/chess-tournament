import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { Ack, ChatMessage, ClientToServerEvents, Color, GameView, ServerToClientEvents } from '@ct/shared-types';
import { API_URL, api, type TokenGetter } from '../../lib/api.ts';

type S = Socket<ServerToClientEvents, ClientToServerEvents>;
export type Conn = 'connecting' | 'online' | 'offline';

/**
 * Live connection to one game. The server is the source of truth: every
 * state it sends replaces ours, and `skew` maps server time to local time
 * so clocks are drawn from the server's values.
 */
export function useGameSocket(gameId: string, token: TokenGetter, meId?: string) {
  const [view, setView] = useState<GameView | null>(null);
  const [color, setColor] = useState<Color | null>(null);
  const [conn, setConn] = useState<Conn>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [skew, setSkew] = useState(0);
  // Bumped whenever the board must be redrawn from the server's state (a move didn't go through).
  const [rev, setRev] = useState(0);
  const sock = useRef<S | null>(null);
  const resyncRef = useRef<() => void>(() => {});
  const meRef = useRef(meId);
  meRef.current = meId;
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const status = view?.status;

  // Chat history; fetched again when the game ends, since players then see spectators' messages too.
  useEffect(() => {
    let stop = false;
    api<ChatMessage[]>(`/api/games/${gameId}/chat`, { token })
      .then((list) => !stop && setChat((cur) => merge(list, cur)))
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [gameId, token, status === 'in_progress']);

  useEffect(() => {
    const s: S = io(API_URL || undefined, {
      // On a bad connection the sign-in token can fail to load: try again rather than join as a spectator.
      auth: (cb) => void tokenWithRetry(token).then((t) => cb({ token: t ?? '' })),
      transports: ['websocket', 'polling'],
      // Come back quickly after a drop; the clock keeps running meanwhile.
      reconnectionDelay: 500,
      reconnectionDelayMax: 3000,
    });
    sock.current = s;
    const accept = (v: GameView) => {
      setSkew(v.serverNow - Date.now());
      setView((old) => (old && old.id === v.id && old.moves.length > v.moves.length && v.status === old.status ? old : v));
    };
    let retry: ReturnType<typeof setTimeout> | undefined;
    const join = () => {
      s.timeout(8000).emit('game:join', { gameId }, (err, res) => {
        if (err) {
          // No answer: the connection is probably dead. Reconnecting rejoins.
          if (s.connected) {
            s.disconnect();
            s.connect();
          }
          return;
        }
        if (!res.ok) {
          setError(res.message ?? res.error);
          return;
        }
        setError(null);
        accept(res.view);
        const me = meRef.current;
        const mine = !!me && (res.view.white.id === me || res.view.black.id === me);
        if (mine && !res.color) {
          // Our player came in signed out (the token didn't load): reconnect signed in.
          clearTimeout(retry);
          retry = setTimeout(() => {
            s.disconnect();
            s.connect();
          }, 1000);
          return;
        }
        setColor(res.color);
      });
    };
    // Bring the board up to date: after a failed move, a tab coming back or the network returning.
    resyncRef.current = () => {
      if (s.connected) join();
      else if (!s.active) s.connect();
    };
    s.on('connect', () => {
      setConn('online');
      join();
    });
    s.on('disconnect', () => setConn('offline'));
    s.on('connect_error', () => setConn('offline'));
    s.on('game:state', (v) => v.id === gameId && accept(v));
    s.on('game:chat', (m) => m.gameId === gameId && setChat((cur) => merge(cur, [m])));

    const resync = () => resyncRef.current();
    const onVisible = () => document.visibilityState === 'visible' && resync();
    window.addEventListener('online', resync);
    window.addEventListener('focus', resync);
    document.addEventListener('visibilitychange', onVisible);
    // A safety net for anything missed on a flaky connection.
    const tick = setInterval(resync, 15_000);
    return () => {
      clearTimeout(retry);
      clearInterval(tick);
      window.removeEventListener('online', resync);
      window.removeEventListener('focus', resync);
      document.removeEventListener('visibilitychange', onVisible);
      s.emit('game:leave', { gameId });
      s.disconnect();
      sock.current = null;
    };
  }, [gameId, token]);

  const call = <T extends object>(fn: (s: S, ack: Ack<T>) => void) =>
    new Promise<({ ok: true } & T) | { ok: false; error: string; message?: string }>((resolve) => {
      const s = sock.current;
      if (!s?.connected) return resolve({ ok: false, error: 'offline', message: 'Reconnecting… try again in a moment.' });
      fn(s, resolve);
    });

  return {
    view, color, conn, error, skew, rev,
    move: (uci: string) =>
      new Promise<{ ok: true; view: GameView } | { ok: false; error: string; message?: string }>((resolve) => {
        const s = sock.current;
        const done = (r: { ok: true; view: GameView } | { ok: false; error: string; message?: string }) => {
          if (r.ok) setView(r.view);
          else {
            // The move didn't go through (or we can't tell): redraw from the server's state.
            setRev((n) => n + 1);
            resyncRef.current();
          }
          resolve(r);
        };
        if (!s?.connected) return done({ ok: false, error: 'offline', message: 'You are offline, so your move was not sent. Play it again once you are back.' });
        s.timeout(8000).emit('game:move', { gameId, ply: view?.moves.length ?? 0, uci }, (err, res) =>
          done(err ? { ok: false, error: 'timeout', message: 'Your connection is slow. Checking whether your move arrived…' } : res));
      }),
    resign: () => call((s, ack) => s.emit('game:resign', { gameId }, ack)),
    offerDraw: () => call((s, ack) => s.emit('game:draw:offer', { gameId }, ack)),
    respondDraw: (accept: boolean) => call((s, ack) => s.emit('game:draw:respond', { gameId, accept }, ack)),
    chat,
    sendChat: (text: string) =>
      call<{ message: ChatMessage }>((s, ack) => s.emit('game:chat', { gameId, text }, ack)).then((r) => {
        if (r.ok) setChat((cur) => merge(cur, [r.message]));
        return r;
      }),
  };
}

/** The sign-in token, retried a few times if it fails to load on a bad connection. */
async function tokenWithRetry(token: TokenGetter) {
  for (let i = 0; ; i++) {
    try {
      return await token();
    } catch {
      if (i >= 2) return null;
      await new Promise((r) => setTimeout(r, 700 * (i + 1)));
    }
  }
}

/** Merge message lists by id, oldest first, keeping the last 200. */
function merge(a: ChatMessage[], b: ChatMessage[]) {
  const byId = new Map([...a, ...b].map((m) => [m.id, m]));
  return [...byId.values()].sort((x, y) => x.at.localeCompare(y.at)).slice(-200);
}
