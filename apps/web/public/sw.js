/* Service worker: shows push notifications on the device, even with the site closed. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const scope = self.registration.scope; // e.g. https://host/chess-tournament/
  const url = data.link ? new URL(String(data.link).replace(/^\//, ''), scope).href : scope;
  event.waitUntil(
    self.registration.showNotification(data.title || 'Chess Tournament', {
      body: data.body || '',
      tag: data.tag,
      icon: new URL('icon-192.png', scope).href,
      badge: new URL('badge-96.png', scope).href,
      data: { url },
    }),
  );
});

// Tapping a notification opens the page it's about, reusing an open tab when there is one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const tab of tabs) {
      if (tab.url.startsWith(self.registration.scope) && 'focus' in tab) {
        await tab.focus();
        if ('navigate' in tab) await tab.navigate(url).catch(() => undefined);
        else tab.postMessage({ type: 'open', url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
