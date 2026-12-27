// Сначала сеть, при отсутствии связи из кэша: обновления приходят сами, офлайн всё открывается.
const CACHE = "fit-tracket-v1";
const SHELL = ["./", "./index.html", "./css/app.css", "./tokens.css", "./base.css", "./manifest.webmanifest", "./icons/icon.svg", "./icons/apple-touch-icon.png", "./js/app.js", "./js/engine.js", "./js/store.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const fonts = await (await fetch("./fonts.css")).text();
      // addAll не принимает дубли, а переменный шрифт встречается в css на каждый вес
      const files = [...new Set([...fonts.matchAll(/url\("\.\/([^"]+)"\)/g)].map((m) => `./${m[1]}`))];
      await cache.addAll([...SHELL, ...files]);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const fresh = await fetch(req);
        if (fresh.ok) cache.put(req, fresh.clone());
        return fresh;
      } catch {
        return (await cache.match(req)) || (await cache.match("./index.html"));
      }
    })(),
  );
});
