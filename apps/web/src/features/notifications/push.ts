import { api } from '../../lib/api.ts';

type Token = () => Promise<string | null>;
const BASE = import.meta.env.BASE_URL;

/** Register the service worker that shows notifications on the device. */
export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE }).catch((e) => console.warn('service worker failed', e));
}

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export type PushState = 'unsupported' | 'install-first' | 'denied' | 'off' | 'on';

/** Whether this device can get push notifications, and whether it's on. */
export async function pushState(): Promise<PushState> {
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  // iPhone and iPad only allow push for sites added to the Home Screen.
  if (!supported) return isIos() && !isStandalone() ? 'install-first' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration(BASE);
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

function keyBytes(base64: string) {
  const s = atob((base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/** Ask permission, subscribe this device and tell the server. Returns the new state or an error message. */
export async function enablePush(token: Token): Promise<PushState | string> {
  const { publicKey } = await api<{ publicKey: string | null }>('/api/push/key');
  if (!publicKey) return "Device notifications aren't switched on for this site yet.";
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const reg = (await navigator.serviceWorker.getRegistration(BASE)) ?? (await navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE }));
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  await api('/api/me/push', { method: 'POST', token, body: sub.toJSON() });
  return 'on';
}

export async function disablePush(token: Token): Promise<PushState> {
  const reg = await navigator.serviceWorker.getRegistration(BASE);
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api('/api/me/push', { method: 'DELETE', token, body: { endpoint: sub.endpoint } }).catch(() => undefined);
    await sub.unsubscribe();
  }
  return 'off';
}

/** After sign-in, make sure the server links this device to the signed-in player. */
export async function syncPush(token: Token) {
  if ((await pushState()) !== 'on') return;
  const reg = await navigator.serviceWorker.getRegistration(BASE);
  const sub = await reg?.pushManager.getSubscription();
  if (sub) await api('/api/me/push', { method: 'POST', token, body: sub.toJSON() }).catch(() => undefined);
}
