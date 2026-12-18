// 只预缓存公开的应用外壳。配对链接可能携带令牌，任何带参数的访问都不能生成缓存条目。
const PREFIX = 'dsh-remote-'
const CACHE = PREFIX + '__DSH_CACHE_VERSION__'
const SHELL = ['/', '/index.html', '/app.js', '/app.css', '/manifest.webmanifest', '/icon.png', '/icon-192.png', '/icon-512.png', '/icon-maskable.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(SHELL.map(path => new Request(path, { cache: 'reload' }))))
    .then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()))
})

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const { origin, pathname } = new URL(event.request.url)
  if (origin !== self.location.origin || !SHELL.includes(pathname)) return
  event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(pathname)) || fetch(pathname)))
})
