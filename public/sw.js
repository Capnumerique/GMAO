// Service worker minimal : rend GMAO Promeo installable et affiche la coquille de l'application hors connexion.
// Les données (/api) ne sont JAMAIS mises en cache : elles contiennent des informations d'accès et doivent rester à jour.
const CACHE = "gmao-shell-v6";
const SHELL = ["/", "/index.html", "/style.css", "/fonts.css", "/app.js", "/qr.js", "/manifest.webmanifest", "/icon-192.png", "/favicon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return; // réseau direct
  // Réseau d'abord (toujours la dernière version), cache en secours quand le réseau est coupé.
  e.respondWith(fetch(r).then((res) => {
    if (res.ok) { const copie = res.clone(); caches.open(CACHE).then((c) => c.put(r, copie)); }
    return res;
  }).catch(() => caches.match(r).then((m) => m || (r.mode === "navigate" ? caches.match("/index.html") : Response.error()))));
});
