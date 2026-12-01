// Service Worker: macht die App offline-fähig. Speichert NUR die eigenen App-Dateien.
// API-Daten liegen in IndexedDB; Bilder nutzt der normale Browser-Cache (keine undurchsichtigen Antworten im SW-Cache).
// Bei jeder Änderung an App-Dateien VERSION erhöhen – dann wird der alte Cache gelöscht und ein Update angeboten.
const VERSION = '1.1.0';
const CACHE = `mtg-sammlung-shell-${VERSION}`;

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './src/main.js',
  './src/config.js',
  './src/core/security.js',
  './src/core/identity.js',
  './src/core/variants.js',
  './src/core/model.js',
  './src/core/collection.js',
  './src/core/groups.js',
  './src/core/filters.js',
  './src/core/schema.js',
  './src/core/events.js',
  './src/core/i18n.js',
  './src/data/scryfall.js',
  './src/data/storage.js',
  './src/data/repository.js',
  './src/ui/dom.js',
  './src/ui/app.js',
  './src/ui/components/overlay.js',
  './src/ui/components/filterBar.js',
  './src/ui/components/cardGrid.js',
  './src/ui/components/cardSheet.js',
  './src/ui/components/symbols.js',
  './src/ui/views/setsView.js',
  './src/ui/views/setView.js',
  './src/ui/views/cardsView.js',
  './src/ui/views/packView.js',
  './src/ui/views/settingsView.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('mtg-sammlung-shell-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  // Nur Nachrichten von eigenen Fenstern akzeptieren.
  if (event.source && event.source.url && new URL(event.source.url).origin !== self.location.origin) return;
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Fremde Hosts: Browser regelt das selbst

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('./index.html')));
    return;
  }
  event.respondWith((async () => {
    const cached = await caches.match(req, { ignoreSearch: true });
    if (cached) return cached;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  })());
});
