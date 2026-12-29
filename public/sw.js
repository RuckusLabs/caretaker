self.addEventListener('push', (event) => {
  const { body = 'You have a new update.', notice } = event.data?.json() || {};
  event.waitUntil(
    self.registration.showNotification('Caretaker', {
      body,
      data: { notice },
      icon: new URL('./cats-192.png?v=cats2', self.registration.scope).href,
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
