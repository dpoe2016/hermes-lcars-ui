// sw.js — minimal app-shell service worker.
//
// Network-first: the live app always wins when reachable, and the cached shell is
// only a fallback (e.g. the installed icon opened while the bridge is briefly down).
// The gateway proxy (/api/*, /assets/*, …) is never intercepted — only same-origin
// GETs of the static shell are cached. Paths are relative so the worker also works
// when hosted under a sub-path (e.g. GitHub Pages). Dependency-free, like the rest.
const CACHE = 'lcars-shell-v2'
const INDEX = new URL('index.html', self.location).href
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'favicon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(CORE))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'skip-waiting') self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  // Never intercept the gateway proxy, assets, or the health probe.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/assets/') ||
      url.pathname.startsWith('/dashboard-plugins/') || url.pathname.startsWith('/__ui/')) return
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic' && !res.headers.get('x-lcars-login')) {
          const copy = res.clone()
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {})
        }
        return res
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match(INDEX) : undefined))),
  )
})
