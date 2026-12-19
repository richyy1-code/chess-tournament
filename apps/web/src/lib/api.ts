/** Base URL of the API. Empty in dev (Vite proxies /api), set in production builds. */
export const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { signal, credentials: 'include' });
  const body = (await res.json()) as T;
  if (!res.ok && res.status !== 503) throw new Error(`HTTP ${res.status}`);
  return body;
}
