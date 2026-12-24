// Sampark helper kept by the browser: shows a notification when a message arrives while the app is closed, and opens the
// chat when the notification is tapped. It keeps no pages, messages or files.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', function (e) {
  var d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = {}; }
  var c = +d.c || 0;
  e.waitUntil(self.registration.showNotification(String(d.t || 'Sampark').slice(0, 80), { body: String(d.b || 'New message').slice(0, 200), tag: 'sampark' + c, renotify: true, icon: '../icon.svg', data: { c: c } }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var c = e.notification.data && +e.notification.data.c, scope = self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (l) {
    for (var i = 0; i < l.length; i++) if (l[i].url.indexOf(scope) === 0) { l[i].postMessage({ open: c }); return l[i].focus ? l[i].focus() : null; }
    return self.clients.openWindow(scope + (c ? '?open=' + c : ''));
  }));
});
