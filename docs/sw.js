// 앱 화면 파일을 저장해 두어 빨리 열리게 합니다. (데이터와 사진은 저장하지 않고 항상 Supabase에서 가져옵니다)
const CACHE = 'gb-receipts-v12';
const SHELL = ['./', './index.html', './app.js', './core.js', './orders.js', './fonts/fonts.css', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // 같은 사이트의 화면 파일: 인터넷을 먼저 시도하고(새 버전 반영), 안 되면 저장본을 씁니다.
  if (u.origin === location.origin) {
    e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
    return;
  }
  // Supabase 라이브러리(jsdelivr): 버전이 고정되어 있으므로 저장본을 먼저 씁니다.
  if (u.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(caches.match(e.request).then(m => m || fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })));
  }
});
