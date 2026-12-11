// Qorvexa service worker: keeps an offline copy of the app.
//
// Must be a real file next to index.html, served over https (GitHub Pages).
// Browsers refuse to register a worker from a blob: URL, which is why the
// old in-page worker never ran.
//
// Qorvexa shares the website non-creative.github.io with other apps (Morsel).
// Caches are shared per website, so this worker only ever creates and deletes
// caches whose names start with "qorvexa-", and only reads from its own cache.
//
// Strategy
//  - The app page: network first, so an update shows up on the next online
//    open. If the network is down, or slower than 3.5 s (gym wifi), the saved
//    copy is used. Every good online load refreshes the saved copy.
//  - Google Fonts (text and icon font): cache first, refreshed in the
//    background, so icons still look right offline.
//  - Everything else (Supabase sync) goes straight to the network, never cached.
//
// Bump CACHE only when this file's caching behaviour changes.

const CACHE = 'qorvexa-shell-v1';
const SHELL = new URL('./index.html', self.location).href;
const NAV_TIMEOUT = 3500;

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE)
      .then(c => c.add(new Request(SHELL, { cache: 'no-cache' })))
      .catch(() => {})                       // offline install: the first online load fills it
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(k => k !== CACHE && k.startsWith('qorvexa-'))   // never another app's caches
        .map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const fromCache = req => caches.open(CACHE).then(c => c.match(req, { ignoreSearch: true }));

function page(event) {
  const saved = () => fromCache(SHELL);
  const network = fetch(event.request, { cache: 'no-cache' }).then(res => {
    if (res && res.ok) {
      const copy = res.clone();
      event.waitUntil(caches.open(CACHE).then(c => c.put(SHELL, copy)));
    }
    return res;
  });
  // Network first, but don't leave someone staring at a blank screen on bad wifi.
  const slow = new Promise(resolve => setTimeout(resolve, NAV_TIMEOUT)).then(saved);
  return Promise.race([network.catch(saved), slow.then(s => s || network)])
    .then(res => res || network)
    .catch(() => saved().then(s => s || Response.error()));
}

function isFont(url) {
  return url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
}

function font(event) {
  const req = event.request;
  return fromCache(req).then(cached => {
    const network = fetch(req).then(res => {
      if (res && (res.ok || res.type === 'opaque')) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
      }
      return res;
    });
    if (cached) { event.waitUntil(network.catch(() => {})); return cached; }
    return network;
  });
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (req.mode === 'navigate' && url.origin === self.location.origin) { event.respondWith(page(event)); return; }
  if (isFont(url)) { event.respondWith(font(event)); return; }
  // anything else: not handled here (Supabase must always be live)
});
