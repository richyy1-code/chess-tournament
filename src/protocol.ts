import type { Promo } from './game';

/** Messages exchanged between the two players' browsers. */
export type Msg =
  | { type: 'move'; from: string; to: string; promotion?: Promo }
  | { type: 'sync'; pgn: string }
  | { type: 'reset' }
  | { type: 'ping' }
  | { type: 'bye' };

const SQ = /^[a-h][1-8]$/;

/** Validate data from the other peer; anything malformed is dropped. */
export function parseMsg(data: unknown): Msg | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  switch (d.type) {
    case 'move':
      if (typeof d.from !== 'string' || !SQ.test(d.from)) return null;
      if (typeof d.to !== 'string' || !SQ.test(d.to)) return null;
      if (d.promotion !== undefined && !['q', 'r', 'b', 'n'].includes(d.promotion as string)) return null;
      return { type: 'move', from: d.from, to: d.to, promotion: d.promotion as Promo | undefined };
    case 'sync':
      return typeof d.pgn === 'string' && d.pgn.length < 100_000 ? { type: 'sync', pgn: d.pgn } : null;
    case 'reset':
    case 'ping':
    case 'bye':
      return { type: d.type };
    default:
      return null;
  }
}

/** Short, readable, hard-to-guess game id. */
export function newGameId(): string {
  const a = new Uint8Array(6);
  crypto.getRandomValues(a);
  return 'ct-' + [...a].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
}

export function isGameId(s: string | null): s is string {
  return !!s && /^ct-[a-z0-9]{6,12}$/.test(s);
}
