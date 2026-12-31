// Frontline service worker: shows push notifications and opens the app when one is tapped.
// Registered from the web app as /sw.js. Push messages are sent by scripts/notify.ts with Web Push.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function show(data) {
  const nuclear = data.kind === 'nuclear';
  const title = data.title || 'Frontline';
  const body = data.body || '';
  const options = {
    body,
    tag: data.tag || 'frontline',
    renotify: true,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    vibrate: nuclear ? [260, 110, 260, 110, 520] : [140],
    requireInteraction: nuclear,
    data: { url: data.url || '/', alertId: data.alertId || '', kind: data.kind || '' },
  };
  return self.registration.showNotification(title, options);
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    try { data = { title: 'Frontline', body: event.data ? event.data.text() : '' }; } catch { data = {}; }
  }
  event.waitUntil(show(data));
});

// The app tells the worker when the nuclear alert was OK'd, or when this device turned notifications off.
self.addEventListener('message', (event) => {
  const d = event.data || {};
  if (d.type === 'ack' && d.id) {
    event.waitUntil(
      self.registration.getNotifications().then((list) => {
        for (const n of list) if (n.data && n.data.alertId === d.id) n.close();
      }),
    );
  }
  if (d.type === 'close-all') {
    event.waitUntil(self.registration.getNotifications().then((list) => list.forEach((n) => n.close())));
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of all) {
        if ('focus' in c) {
          try { c.focus(); } catch { /* keep the current page */ }
          // Reload at the report's link; if the browser blocks that, ask the open app to go there.
          if ('navigate' in c) {
            try { await c.navigate(url); return; } catch { /* fall through */ }
          }
          try { c.postMessage({ type: 'open', url }); } catch { /* nothing else to try */ }
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
