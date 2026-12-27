// Keeps the whole phone version on the phone, so it opens without internet. The build fills in VERSION and FILES.
const VERSION = "__VERSION__";
const FILES = __FILES__;

// A new version is downloaded whole, then waits until every open page is closed: those still need the old files
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" })));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // Other pages on the same website may have caches of their own
    const old = (await caches.keys()).filter((name) => name.startsWith("shooting-") && name !== VERSION);
    await Promise.all(old.map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const saved = await cache.match(request.mode === "navigate" ? "./" : request, { ignoreSearch: true });
    return saved ?? fetch(request);
  })());
});
