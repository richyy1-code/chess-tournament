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
export function useGameSocket(gameId: string, token: TokenGetter) {
  const [view, setView] = useState<GameView | null>(null);
  const [color, setColor] = useState<Color | null>(null);
  const [conn, setConn] = useState<Conn>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [skew, setSkew] = useState(0);
  const sock = useRef<S | null>(null);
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
      auth: (cb) => void token().then((t) => cb({ token: t ?? '' })),
      transports: ['websocket', 'polling'],
    });
    sock.current = s;
    const accept = (v: GameView) => {
      setSkew(v.serverNow - Date.now());
      setView((old) => (old && old.id === v.id && old.moves.length > v.moves.length && v.status === old.status ? old : v));
    };
    s.on('connect', () => {
      setConn('online');
      s.emit('game:join', { gameId }, (res) => {
        if (res.ok) {
          setError(null);
          setColor(res.color);
          accept(res.view);
        } else setError(res.message ?? res.error);
      });
    });
    s.on('disconnect', () => setConn('offline'));
    s.on('connect_error', () => setConn('offline'));
    s.on('game:state', (v) => v.id === gameId && accept(v));
    s.on('game:chat', (m) => m.gameId === gameId && setChat((cur) => merge(cur, [m])));
    return () => {
      s.emit('game:leave', { gameId });
      s.disconnect();
      sock.current = null;
    };
  }, [gameId, token]);

  const call = <T extends object>(fn: (s: S, ack: Ack<T>) => void) =>
    new Promise<({ ok: true } & T) | { ok: false; error: string; message?: string }>((resolve) => {
      const s = sock.current;
      if (!s?.connected) return resolve({ ok: false, error: 'offline', message: 'Reconnecting…' });
      fn(s, resolve);
    });

  return {
    view, color, conn, error, skew,
    move: (uci: string) =>
      call<{ view: GameView }>((s, ack) => s.emit('game:move', { gameId, ply: view?.moves.length ?? 0, uci }, ack)).then((r) => {
        if (r.ok) setView(r.view);
        return r;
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

/** Merge message lists by id, oldest first, keeping the last 200. */
function merge(a: ChatMessage[], b: ChatMessage[]) {
  const byId = new Map([...a, ...b].map((m) => [m.id, m]));
  return [...byId.values()].sort((x, y) => x.at.localeCompare(y.at)).slice(-200);
}
