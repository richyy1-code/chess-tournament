import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';

/**
 * Abuse limits. Numbers are per client IP (Render sits in front, so
 * Express trusts one proxy hop). They're generous for real people: a page
 * makes a handful of requests, and play goes over the socket, not HTTP.
 */
export interface LimitOptions {
  /** Requests per minute for any /api route (default 300). */
  perMinute?: number;
  /** Writes (POST/PUT/PATCH/DELETE) per minute (default 60). */
  writesPerMinute?: number;
}

export function apiLimits(opts: LimitOptions = {}): RequestHandler[] {
  const common = { windowMs: 60_000, standardHeaders: 'draft-8' as const, legacyHeaders: false };
  const message = (text: string) => ({ error: 'rate_limited', message: text });
  return [
    rateLimit({ ...common, limit: opts.perMinute ?? 300, message: message('Too many requests. Wait a moment and try again.') }),
    rateLimit({
      ...common,
      limit: opts.writesPerMinute ?? 60,
      skip: (req) => req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS',
      message: message('Too many changes in a short time. Wait a moment and try again.'),
    }),
  ];
}

/**
 * Per-socket event budget: a token bucket refilled at `rate` events per
 * second up to `burst`. Over budget, events are refused; a socket that keeps
 * flooding (refused `kickAfter` times in a row) is disconnected.
 */
export function socketBudget(rate = 10, burst = 30, kickAfter = 50) {
  let tokens = burst;
  let last = Date.now();
  let refused = 0;
  return {
    /** true to let the event through; 'kick' when the socket should be dropped. */
    take(): true | false | 'kick' {
      const now = Date.now();
      tokens = Math.min(burst, tokens + ((now - last) / 1000) * rate);
      last = now;
      if (tokens >= 1) {
        tokens -= 1;
        refused = 0;
        return true;
      }
      refused += 1;
      return refused >= kickAfter ? 'kick' : false;
    },
  };
}

/** Client IP for a socket handshake, honouring one proxy hop like Express does. */
export function handshakeIp(headers: Record<string, string | string[] | undefined>, address: string) {
  const fwd = headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',').map((s) => s.trim()).filter(Boolean).at(-1);
  return first || address;
}
