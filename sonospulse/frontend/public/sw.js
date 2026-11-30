// Minimal service worker: makes the app installable as a PWA.
// Network-only on purpose – live state must never come from a stale cache.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
