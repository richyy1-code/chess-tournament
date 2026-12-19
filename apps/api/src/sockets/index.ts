import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '@ct/shared-types';

export type IO = Server<ClientToServerEvents, ServerToClientEvents>;

export function createSocketServer(http: HttpServer, corsOrigins: string[]): IO {
  const io: IO = new Server(http, { cors: { origin: corsOrigins, credentials: true } });
  io.on('connection', (socket) => {
    socket.emit('server:hello', { time: new Date().toISOString() });
    socket.on('client:ping', (ack) => {
      if (typeof ack === 'function') ack({ time: new Date().toISOString() });
    });
  });
  return io;
}
