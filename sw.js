/* CVICU Trainer service worker: lets the installed app (or the website) work without internet.
   - The app page is network-first: online you always get the newest version; offline you get the saved copy.
   - Everything else (icons, handout PDFs and page images) is served from the saved copy and refreshed in the
     background when online.
   - The page can ask it to save every handout ahead of time ({type:'cacheAll', urls}).
   Version: 20270102065046 (stamped by deploy.sh) */
const PURGE = false;   // true for the clean release after a hack (keep it on for some weeks): drops every saved page, handout and podcast
const CACHE = 'cvicu-20270102065046';
const CORE = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'favicon-32.png'];
/* the page is big: fetch it once and save it under both of its names */
async function savePage(c) { const r = await fetch('./'); if (!r.ok) throw new Error('page ' + r.status); await c.put('index.html', r.clone()); await c.put('./', r); }
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => Promise.all([c.addAll(CORE), savePage(c)])).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keep = await caches.open(CACHE);
    for (const k of await caches.keys()) {
      if (k === CACHE || (!PURGE && k === 'cvicu-brief') || !k.startsWith('cvicu-')) continue;   // cvicu-brief = briefings saved for offline (page-managed)
      /* carry saved handouts over to the new version so offline copies survive app updates */
      const old = await caches.open(k);
      if (!PURGE) for (const req of await old.keys()) { if (!(await keep.match(req))) { const r = await old.match(req); if (r) await keep.put(req, r); } }
      await caches.delete(k);
    }
    await self.clients.claim();
  })());
});
const isFront = url => url.pathname.replace(/index\.html$/, '') === new URL(self.registration.scope).pathname;
const isPage = req => req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url); if (url.origin !== location.origin) return;
  if (url.pathname.includes('/briefings/') || req.headers.has('range')) return;   // audio: let the browser stream it (range requests; iOS needs 206)
  if (isPage(req)) {
    e.respondWith((async () => {
      try {
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
        const res = await fetch(req, { signal: ctl.signal, cache: 'no-cache' }); clearTimeout(t);
        /* only the app page itself may become the saved front page, not a handout or another page opened directly */
        if (res.ok && isFront(url)) { const c = await caches.open(CACHE); c.put('index.html', res.clone()); c.put('./', res.clone()); }
        return res;
      } catch (err) {
        const c = await caches.open(CACHE);
        if (!isFront(url)) { const own = await c.match(req, { ignoreSearch: true }); if (own) return own; }
        return (await c.match('index.html')) || (await c.match('./')) || Response.error();
      }
    })());
    return;
  }
  e.respondWith((async () => {
    const c = await caches.open(CACHE), hit = await c.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    return (await net) || Response.error();
  })());
});
self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === 'cacheAll' && Array.isArray(d.urls)) {
    e.waitUntil((async () => {
      const c = await caches.open(CACHE); let done = 0, failed = 0;
      for (const u of d.urls) {
        try { if (!(await c.match(u))) { const r = await fetch(u, { cache: 'no-cache' }); if (r.ok) await c.put(u, r); else failed++; } } catch (err) { failed++; }
        done++; if (e.source) e.source.postMessage({ type: 'cacheProgress', done, total: d.urls.length, failed });
      }
    })());
  }
});
