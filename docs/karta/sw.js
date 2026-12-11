// Kartversionen (docs/karta/). Egen cache med prefixet faltstodkarta-, rör aldrig huvudappens cache. Höj VERSION vid varje uppdatering.
const VERSION = 'faltstodkarta-v31';
const FILER = ['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png', './config.js', './msal-browser.min.js'];
// Extrafiler som cachas om de finns. Saknas en av dem stoppas inte uppdateringen.
const EXTRA = ['./instruktion.pdf', './geotiff.min.js', './sql-wasm.js', './sql-wasm.wasm'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILER).then(() => Promise.all(EXTRA.map(f => c.add(f).catch(() => null)))) ).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('faltstodkarta-') && n !== VERSION).map(n => caches.delete(n)))).then(() => self.clients.claim())); });
// Bara riktiga svar från den egna servern cachas (inte inloggningsomdirigeringar eller fel).
const bra = r => r && r.ok && r.type === 'basic' && !r.redirected;
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/.auth/')) return;
  const appSida = /\/(index\.html)?$/.test(url.pathname);
  if (req.mode === 'navigate' && appSida) {
    // Appen öppnas alltid direkt från cachen (fungerar utan nät och utan ny inloggning).
    // Samtidigt hämtas en ny version i bakgrunden om nät och giltig inloggning finns.
    e.respondWith(caches.open(VERSION).then(async c => {
      const cachad = await c.match('./index.html');
      const natet = fetch(req).then(r => { if (bra(r)) c.put('./index.html', r.clone()); return r; }).catch(() => null);
      if (cachad) { e.waitUntil(natet); return cachad; }
      return (await natet) || new Response('Fältstöd: öppna appen med nätuppkoppling första gången.', {status: 503, headers: {'Content-Type': 'text/plain; charset=utf-8'}});
    }));
    return;
  }
  e.respondWith(caches.match(req).then(r => r || fetch(req).then(n => { if (bra(n)) caches.open(VERSION).then(c => c.put(req, n.clone())); return n; })));
});
