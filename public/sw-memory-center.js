// Retire the old interceptor. Its entries have no reliable account binding.
// Leave IndexedDB untouched pending a consented migration. Never replay as
// whoever is currently signed in or return a fabricated receipt while offline.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.registration.unregister()));
