// Service worker simples: cache da casca do app para abrir rápido no iPhone.
// Fotos e dados nunca são cacheados aqui; vêm do Supabase com login.
const CACHE = "prisma-v15";
const SHELL = ["./", "index.html", "styles.css", "app.js", "config.js", "manifest.webmanifest", "icon-192.png", "icon-512.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
  ).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // Supabase/CDN: rede direto
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request))
  );
});

// ---- Web Push (igual Fynvault): proposta pronta, urgente editado,
// post agendado/publicado, mesmo com o app fechado. ----
self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { body: e.data ? e.data.text() : "" }; }
  const title = data.title || "Prisma";
  e.waitUntil(self.registration.showNotification(title, {
    body: data.body || "Tem novidade no Prisma para você ver.",
    icon: "icon-192.png",
    badge: "icon-192.png",
    tag: data.tag || "prisma",
    renotify: true,
    data: { url: data.url || "./?tab=agenda" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || "./?tab=agenda", self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope) && "focus" in c) {
        if ("navigate" in c) c.navigate(target).catch(() => {});
        return c.focus();
      }
    }
    return clients.openWindow(target);
  }));
});
