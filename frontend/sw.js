const CACHE_NAME = 'verdaflow-v1';
const urlsToCache = [
  '/',
  '/index.html',
  '/app.js',
  '/manifest.json',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        return cache.addAll(urlsToCache).catch(err => {
          console.log('Cache addAll failed:', err);
        });
      })
  );
});

self.addEventListener('fetch', event => {
  event.respondWith(
    caches.match(event.request)
      .then(response => {
        if (response) {
          return response;
        }

        // Skip caching for icons that don't exist
        if (event.request.url.includes('icon-')) {
          return fetch(event.request).catch(() => {
            return new Response('', { status: 404 });
          });
        }

        return fetch(event.request).catch(() => {
          if (event.request.url.includes('/api/v1/')) {
            return new Response(JSON.stringify({ error: 'Offline mode' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' }
            });
          }

          // Return a basic response for other failed requests
          return new Response('Offline', { status: 503 });
        });
      })
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.filter(cacheName => cacheName !== CACHE_NAME)
          .map(cacheName => {
            return caches.delete(cacheName).catch(err => {
              console.log('Failed to delete cache:', cacheName, err);
            });
          })
      );
    })
  );
});
