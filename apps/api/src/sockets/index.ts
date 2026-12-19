import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import type { ClientToServerEvents, ServerToClientEvents, Ack } from '@ct/shared-types';
import type { AuthAdapter, ResolveUser, CurrentUser } from '../middleware/auth.ts';
import { GameError, GameHub } from '../modules/games/hub.ts';
import { GameChat } from '../modules/chat/chat.service.ts';

export type IO = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, { user?: CurrentUser; games: Set<string> }>;
type Sock = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, { user?: CurrentUser; games: Set<string> }>;

const room = (gameId: string) => `game:${gameId}`;
const gameId = z.uuid();
const moveInput = z.object({ gameId, ply: z.int().min(0).max(2000), uci: z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/) });

function fail(ack: unknown, e: unknown) {
  if (typeof ack !== 'function') return;
  if (e instanceof GameError) (ack as Ack)({ ok: false, error: e.code, message: e.message });
  else {
    console.error(e);
    (ack as Ack)({ ok: false, error: 'internal_error' });
  }
}

export function createSocketServer(
  http: HttpServer,
  deps: { corsOrigins: string[]; auth: AuthAdapter; resolve: ResolveUser; hub: GameHub; chat?: GameChat },
): IO {
  const io: IO = new Server(http, { cors: { origin: deps.corsOrigins, credentials: true } });
  const hub = deps.hub;

  // Sign-in is optional for the connection itself; game actions need it.
  io.use(async (socket, next) => {
    socket.data.games = new Set();
    const token = (socket.handshake.auth as { token?: unknown })?.token;
    if (typeof token === 'string' && token) {
      try {
        const authId = await deps.auth.verifyToken(token);
        if (authId) socket.data.user = await deps.resolve(authId);
      } catch (e) {
        return next(e as Error);
      }
    }
    next();
  });

  io.on('connection', (socket: Sock) => {
    socket.emit('server:hello', { time: new Date().toISOString() });
    // Personal room for notifications.
    if (socket.data.user) void socket.join(`user:${socket.data.user.id}`);
    socket.on('client:ping', (ack) => {
      if (typeof ack === 'function') ack({ time: new Date().toISOString() });
    });

    socket.on('game:join', async (data, ack) => {
      try {
        // Signed-out visitors may watch tournament games; the hub decides.
        const user = socket.data.user;
        const id = gameId.parse(data?.gameId);
        const uid = user?.id ?? null;
        const admin = user?.role === 'admin';
        if (socket.data.games.has(id)) return ack({ ok: true, ...(await hub.snapshot(id, uid, admin)) });
        const res = await hub.join(id, uid, admin);
        socket.data.games.add(id);
        await socket.join([room(id), `${room(id)}:${res.color ? 'players' : 'spectators'}`]);
        ack({ ok: true, ...res });
      } catch (e) {
        fail(ack, e instanceof z.ZodError ? new GameError('invalid', 'Invalid request') : e);
      }
    });

    socket.on('game:leave', async (data) => {
      const id = data?.gameId;
      if (typeof id !== 'string' || !socket.data.games.has(id)) return;
      socket.data.games.delete(id);
      await socket.leave(room(id));
      await socket.leave(`${room(id)}:players`);
      await socket.leave(`${room(id)}:spectators`);
      await hub.leave(id, socket.data.user?.id ?? null);
    });

    socket.on('game:move', async (data, ack) => {
      try {
        const user = socket.data.user;
        if (!user) throw new GameError('unauthenticated', 'Sign in to play');
        const m = moveInput.parse(data);
        if (!socket.data.games.has(m.gameId)) throw new GameError('not_joined', 'Join the game first');
        ack({ ok: true, view: await hub.move(m.gameId, user.id, m.ply, m.uci) });
      } catch (e) {
        fail(ack, e instanceof z.ZodError ? new GameError('invalid', 'Invalid move format') : e);
      }
    });

    socket.on('game:resign', async (data, ack) => {
      try {
        const user = socket.data.user;
        if (!user) throw new GameError('unauthenticated', 'Sign in to play');
        const id = gameId.parse(data?.gameId);
        if (!socket.data.games.has(id)) throw new GameError('not_joined', 'Join the game first');
        await hub.resign(id, user.id);
        ack({ ok: true });
      } catch (e) {
        fail(ack, e instanceof z.ZodError ? new GameError('invalid', 'Invalid request') : e);
      }
    });

    socket.on('game:draw:offer', async (data, ack) => {
      try {
        const user = socket.data.user;
        if (!user) throw new GameError('unauthenticated', 'Sign in to play');
        const id = gameId.parse(data?.gameId);
        if (!socket.data.games.has(id)) throw new GameError('not_joined', 'Join the game first');
        await hub.offerDraw(id, user.id);
        ack({ ok: true });
      } catch (e) {
        fail(ack, e instanceof z.ZodError ? new GameError('invalid', 'Invalid request') : e);
      }
    });

    socket.on('game:draw:respond', async (data, ack) => {
      try {
        const user = socket.data.user;
        if (!user) throw new GameError('unauthenticated', 'Sign in to play');
        const id = gameId.parse(data?.gameId);
        const accept = z.boolean().parse(data?.accept);
        if (!socket.data.games.has(id)) throw new GameError('not_joined', 'Join the game first');
        await hub.respondDraw(id, user.id, accept);
        ack({ ok: true });
      } catch (e) {
        fail(ack, e instanceof z.ZodError ? new GameError('invalid', 'Invalid request') : e);
      }
    });

    socket.on('game:chat', async (data, ack) => {
      try {
        const user = socket.data.user;
        if (!user) throw new GameError('unauthenticated', 'Sign in to chat');
        if (!deps.chat) throw new GameError('unavailable', 'Chat is off');
        const id = gameId.parse(data?.gameId);
        const text = z.string().max(2000).parse(data?.text);
        if (!socket.data.games.has(id)) throw new GameError('not_joined', 'Join the game first');
        const admin = user.role === 'admin';
        const { view, color } = await hub.snapshot(id, user.id, admin);
        const role = GameChat.roleFor(color, admin);
        const message = await deps.chat.post(id, user, role, text);
        // During play, spectators talk among themselves; players see it afterwards.
        const target = GameChat.hiddenFromPlayers(role) && view.status === 'in_progress' ? `${room(id)}:spectators` : room(id);
        io.to(target).emit('game:chat', message);
        ack({ ok: true, message });
      } catch (e) {
        fail(ack, e instanceof z.ZodError ? new GameError('invalid', 'Invalid message') : e);
      }
    });

    socket.on('disconnect', () => {
      const uid = socket.data.user?.id ?? null;
      for (const id of socket.data.games) void hub.leave(id, uid).catch((e) => console.error(e));
    });
  });

  return io;
}

export const roomFor = room;
