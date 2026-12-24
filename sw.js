// Newest copy from the network, saved copy when offline. Never touches Google sign-in or Drive.
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || !(u.origin === location.origin || u.hostname.startsWith("fonts."))) return;
  e.respondWith(caches.open("lw-1").then(async (c) => {
    try { const r = await fetch(e.request, { cache: "no-cache" }); if (r.ok) c.put(e.request, r.clone()); return r; }
    catch (err) { const hit = await c.match(e.request); if (hit) return hit; throw err; }
  }));
});
