/** Base URL of the API. Empty in dev (Vite proxies /api), set in production builds. */
export const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown) {
    super(`HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

export type TokenGetter = () => Promise<string | null>;

export async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; token?: TokenGetter; signal?: AbortSignal; allow503?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  const token = opts.token ? await opts.token() : null;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: opts.signal,
  });
  const body = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok && !(opts.allow503 && res.status === 503)) throw new ApiError(res.status, body);
  return body as T;
}

/** Kept for the health badge. */
export const getJson = <T,>(path: string, signal?: AbortSignal) => api<T>(path, { signal, allow503: true });

/** A readable message for a failed request. */
export function errorText(e: unknown) {
  if (e instanceof ApiError) {
    const b = e.body as { message?: string; details?: { path?: string[]; message?: string }[] } | null;
    if (Array.isArray(b?.details) && b.details[0]?.message) return `${b.details[0].path?.join('.') ?? ''} ${b.details[0].message}`.trim();
    return b?.message ?? `Request failed (${e.status})`;
  }
  return 'Request failed';
}
