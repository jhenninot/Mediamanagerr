// Service worker Mediamanagerr : rend l'appli installable et accélère son ouverture.
// Les données (/api) ne sont jamais mises en cache : elles viennent toujours du serveur.
const VERSION = 'mm-v3';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  // Pages : réseau d'abord (pour avoir la dernière version), cache si hors ligne
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          // pages annexes (ex. /liens-test.html) : pas en cache à la place de l'appli
          if (!url.pathname.endsWith('.html')) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put('/', copy));
          }
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  // Fichiers compilés (noms uniques) et icônes : cache d'abord
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
});

// ─── Alertes push ───
self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { body: e.data?.text() };
  }
  const actions = d.optimize
    ? [
        { action: 'optimize', title: "Optimiser l'espace" },
        { action: 'open', title: 'Voir la fiche' },
      ]
    : d.watch
    ? [
        { action: 'watch', title: 'Regarder' },
        { action: 'open', title: 'Voir la fiche' },
      ]
    : [];
  e.waitUntil(
    self.registration.showNotification(d.title || 'Mediamanagerr', {
      body: d.body || '',
      icon: d.icon || '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      image: d.image || undefined,
      tag: d.tag || undefined,
      renotify: !!d.tag,
      lang: 'fr',
      data: { url: d.url || '/', watch: d.watch || null, optimize: d.optimize || null },
      actions,
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { watch, optimize } = e.notification.data || {};
  const url = e.action === 'optimize' && optimize ? optimize : e.notification.data?.url;
  if (e.action === 'watch' && watch) {
    e.waitUntil(self.clients.openWindow(watch));
    return;
  }
  const target = new URL(url || '/', location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const win = list.find((c) => new URL(c.url).origin === location.origin);
      if (win) {
        win.postMessage({ type: 'mm-open', url: target });
        return win.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
