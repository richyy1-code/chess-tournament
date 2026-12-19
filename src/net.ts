import Peer, { type DataConnection } from 'peerjs';
import { parseMsg, type Msg } from './protocol';

/**
 * Signalling server. Defaults to PeerJS's free public cloud; set
 * VITE_PEER_HOST (and optionally VITE_PEER_PORT / VITE_PEER_PATH /
 * VITE_PEER_SECURE) at build time to use your own `peer` server.
 */
const env = import.meta.env;
const peerOptions = env.VITE_PEER_HOST
  ? {
      host: env.VITE_PEER_HOST as string,
      port: Number(env.VITE_PEER_PORT ?? 443),
      path: (env.VITE_PEER_PATH as string) ?? '/',
      secure: env.VITE_PEER_SECURE !== 'false',
    }
  : {};

const HEARTBEAT_EVERY = 3000;
const HEARTBEAT_TIMEOUT = 10000;

export type NetEvents = {
  onOpen(): void;
  onMsg(m: Msg): void;
  onClose(): void;
  onError(text: string): void;
};

/**
 * A peer-to-peer link between two browsers. PeerJS's free public server
 * only introduces the two players; moves then go directly between them.
 */
export class Net {
  private peer: Peer;
  private conn: DataConnection | null = null;
  private ev: NetEvents;

  private constructor(peer: Peer, ev: NetEvents) {
    this.peer = peer;
    this.ev = ev;
    peer.on('error', (e) => ev.onError(describe(e.type)));
  }

  /** Host: register `id` and wait for the opponent to join. */
  static host(id: string, ev: NetEvents, onReady: () => void): Net {
    const net = new Net(new Peer(id, peerOptions), ev);
    net.peer.on('open', onReady);
    net.peer.on('connection', (c) => {
      if (net.conn?.open) {
        c.on('open', () => c.close()); // game is full
        return;
      }
      net.attach(c);
    });
    return net;
  }

  /** Guest: connect to the host's game id. */
  static join(id: string, ev: NetEvents): Net {
    const net = new Net(new Peer(peerOptions), ev);
    net.peer.on('open', () => net.attach(net.peer.connect(id, { reliable: true, serialization: 'json' })));
    return net;
  }

  private attach(c: DataConnection) {
    this.conn = c;
    let lastSeen = Date.now();
    let closed = false;
    let timer = 0;
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      if (this.conn === c) this.conn = null;
      c.close();
      this.ev.onClose();
    };
    c.on('open', () => {
      // WebRTC can take a long time to notice a vanished peer, so keep a heartbeat.
      timer = window.setInterval(() => {
        if (Date.now() - lastSeen > HEARTBEAT_TIMEOUT) close();
        else this.send({ type: 'ping' });
      }, HEARTBEAT_EVERY);
      this.ev.onOpen();
    });
    c.on('data', (d) => {
      lastSeen = Date.now();
      const m = parseMsg(d);
      if (!m || m.type === 'ping') return;
      if (m.type === 'bye') close();
      else this.ev.onMsg(m);
    });
    c.on('close', close);
    c.on('error', close);
  }

  send(m: Msg) {
    if (this.conn?.open) this.conn.send(m);
  }

  get connected(): boolean {
    return !!this.conn?.open;
  }

  destroy() {
    this.send({ type: 'bye' });
    this.peer.destroy();
  }
}

function describe(type: string): string {
  switch (type) {
    case 'peer-unavailable':
      return 'That game was not found. The host may have closed the page.';
    case 'unavailable-id':
      return 'That game id is already in use. Start a new online game.';
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':
      return 'Could not reach the connection server. Check your internet and try again.';
    case 'browser-incompatible':
      return 'This browser does not support online play.';
    default:
      return `Connection problem (${type}).`;
  }
}
