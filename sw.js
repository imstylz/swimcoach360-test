/* SwimCoach 360 — service worker : l'app s'ouvre toujours depuis le téléphone, même si le réseau est très lent.
   IMPORTANT : changer CACHE à chaque mise à jour, sinon les téléphones gardent l'ancienne version. */
const CACHE = 'essai360-v1.2';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'chrono.js', 'manifest.json', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  // « reload » : tous les fichiers viennent du serveur, jamais d'un mélange de versions.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('essai360-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Google Sheets : toujours en direct
  e.respondWith(caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r || fetch(e.request)));
});
