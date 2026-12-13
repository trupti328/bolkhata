// Service worker: keeps a copy of the app on the phone, so BolKhata opens
// even with no internet. It only stores the app's own files. Shop data is
// already on the phone (localStorage), and voice still needs internet.
//
// It sits between the page and the internet. Every time the page asks for
// a file, the "fetch" event below decides where the answer comes from.

// Change this name when the list of files changes, so old copies are thrown away.
const CACHE = 'bolkhata-v22';

// Every file the app needs to start. Paths are relative to this file, so the
// same list works on localhost and on GitHub Pages (/bolkhata/).
// test/offline.test.js checks this list against the public folder.
const FILES = [
  './',
  './index.html',
  './styles.css',
  './icon.svg',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './app.js',
  './voice.js',
  './version.js',
  './lib/catalog.js',
  './lib/dialog.js',
  './lib/format.js',
  './lib/import.js',
  './lib/onboarding.js',
  './lib/lang.js',
  './lib/ledger.js',
  './lib/parser.js',
  './lib/money-text.js',
  './lib/sms.js',
  './lib/alerts.js',
  './lib/soundbox.js',
  './lib/reconcile.js', './lib/digest.js', './lib/digest-text.js', './lib/nightly.js',
  './lib/payments.js',
  './lib/ai.js',
  './lib/sync.js',
  './lib/motion.js',
  './lib/llm-core.js',
  './lib/updates.js',
  './lib/site-config.js',
  './lib/listen-filter.js',
  './pay.html',
  './tour.js',
  './lib/drive-config.js',
  './drive.js',
  './screen.html',
  './screen.js',
  './screen-views.js',
  './screen.css',
  './lib/replies.js',
  './lib/seed.js',
  './lib/storage.js',
  './lib/text.js',
  './lib/ui-text.js',
];

// Optional vendor libraries dropped in alongside public/ (cached when present so a missing
// optional file does not abort offline caching for the rest of the app).
const OPTIONAL_FILES = [
  './vendor/xlsx.mini.min.js',
];

// 1. Install: save a copy of every required file, plus any optional vendor file that exists.
self.addEventListener('install', (event) => {
  // cache: 'reload' fetches every file fresh from the server, not from the browser's own cache.
  event.waitUntil(caches.open(CACHE).then(async (cache) => {
    await cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
    await Promise.allSettled(OPTIONAL_FILES.map((f) => cache.add(new Request(f, { cache: 'reload' }))));
  }));
  self.skipWaiting(); // start working without waiting for old tabs to close
});

// 2. Activate: delete copies saved under an older CACHE name.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

// 3. Fetch: answer the page's requests for our own files.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Only our own files. WhatsApp links and anything else go straight to the internet.
  const url = new URL(request.url);
  // The server's answers (/api/health, /api/parse) are live, never from the offline copy.
  // update.json says whether a new version is out: always asked of the internet, never kept.
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.includes('/api/') || url.pathname.endsWith('/update.json')) return;
  event.respondWith(answer(request));
});

// Helpers for answer().

// The saved copy of a file, or undefined if it was never saved.
function fromCache(request) {
  return caches.match(request, { ignoreSearch: true });
}

// Save a fresh copy for next time. Only good answers (status 200) are kept.
// The copy is made right away, before the page starts reading the response.
function saveToCache(request, response) {
  if (!response.ok) return Promise.resolve();
  const copy = response.clone();
  return caches.open(CACHE).then((cache) => cache.put(request, copy));
}

// How long to wait for the internet before using the saved copy.
// A shop's 2G connection can hang for a long time without failing.
const SLOW_MS = 3000;

// Internet first, so every fix reaches the phone straight away.
// If the internet is gone, or gives no answer within SLOW_MS, use the saved copy.
async function answer(request) {
  // Ask the server itself, not the browser's short-term cache (GitHub Pages lets browsers
  // reuse a file for 10 minutes). 'no-cache' sends a tiny "has it changed?" request, so a
  // fix reaches the phone the next time the app opens. A page load (navigate) has to be
  // rebuilt from its address to change how it is fetched.
  const fresh = request.mode === 'navigate'
    ? new Request(request.url, { cache: 'no-cache', credentials: 'same-origin' })
    : new Request(request, { cache: 'no-cache' });
  const fromInternet = fetch(fresh).then((response) => {
    saveToCache(request, response);
    return response;
  });
  fromInternet.catch(() => {}); // if we stop waiting for it, its failure is expected

  try {
    return await withTimeout(fromInternet, SLOW_MS);
  } catch {
    const saved = await fromCache(request);
    if (saved) return saved;
    // Nothing saved yet (first visit on a slow line): keep waiting for the internet.
    try {
      return await fromInternet;
    } catch {
      return Response.error();
    }
  }
}

// The same promise, but it fails if it takes longer than `ms`.
function withTimeout(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('slow')), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// Tapping a notification (new version, evening khata) opens the app, or brings it forward.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = open.find((c) => !new URL(c.url).pathname.endsWith('screen.html'));
    if (app) return app.focus();
    return self.clients.openWindow('./');
  })());
});
