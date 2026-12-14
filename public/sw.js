'use strict';
// Service worker: shows pushes and opens Pult on tap. No caching – Pult always shows live data.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { title: 'Pult', body: event.data ? event.data.text() : '' };
  }
  const shown = self.registration.showNotification(d.title || 'Pult', {
    body: d.body || '',
    tag: d.id ? `e${d.id}` : 'pult',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: d.url || '/' },
    requireInteraction: !!d.urgent,
  });
  const badge = 'setAppBadge' in navigator && typeof d.badge === 'number' ? navigator.setAppBadge(d.badge).catch(() => {}) : null;
  event.waitUntil(Promise.all([shown, badge]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(self.location.origin) && 'focus' in c) {
          return c.focus().then((w) => (w && 'navigate' in w ? w.navigate(url) : w));
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
