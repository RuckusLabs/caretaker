import { spanishNotice } from './messages.js';
async function pushText(body, notice) {
  if (notice) return body;
  try {
    const cache = await caches.open('caretaker-preferences-v1');
    const response = await cache.match(new URL('./language', self.registration.scope));
    if ((await response?.text()) === 'es') return spanishNotice(body);
  } catch {
    /* Deliver the original reminder if storage is unavailable. */
  }
  return body;
}
self.addEventListener('push', (event) => {
  const { body = 'You have a new update.', notice } = event.data?.json() || {};
  event.waitUntil(
    pushText(body, notice).then(async (text) => {
      await self.registration.showNotification('Caretaker', {
        body: text,
        data: { notice },
        icon: new URL('./cats-192.png?v=cats2', self.registration.scope).href,
      });
      if (notice && self.clients) {
        for (const tab of await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
          if (tab.url.startsWith(self.registration.scope)) tab.postMessage({ inbox: true });
      }
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const tabs = await clients.matchAll({ type: 'window', includeUncontrolled: true });
      const notice = event.notification.data?.notice;
      if (notice) {
        const url = new URL('admin.html', self.registration.scope).href;
        const admin = tabs.find((t) => t.url.startsWith(url));
        if (admin) {
          await admin.focus();
          admin.postMessage({ notice });
          return;
        }
        return clients.openWindow(url + '#notice=' + notice);
      }
      const tab = tabs.find((t) => t.url.startsWith(self.registration.scope));
      if (tab) return tab.focus();
      return clients.openWindow(self.registration.scope);
    })(),
  );
});
