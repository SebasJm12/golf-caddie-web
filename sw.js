/* Service worker básico (Fase 3): la PWA abre sin internet.
 * - Primero la red (así cada despliegue se ve enseguida) y, si no hay
 *   conexión, lo último guardado.
 * - Solo archivos de la app (mismo origen). Supabase y /api no pasan por
 *   aquí: los datos se sincronizan con su propia cola offline.
 */
const CACHE = 'golf-caddie-v5';
const APP = ['./', './index.html', './config.js', './supabase.js', './nube.js', './historial.js', './caddie.js', './vendor/supabase-js-2.49.4.js', './manifest.json', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(APP)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.netlify/')) return;
  e.respondWith(
    fetch(req).then(res => {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then(r => r || (req.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});
