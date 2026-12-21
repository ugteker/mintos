const CACHE = "mintos-v90";
const SHELL = ["/", "/app.js", "/style.css", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  const doc = e.request.mode === "navigate" || e.request.destination === "document";
  // Der ngrok-Tunnel zeigt sonst eine Hinweisseite (HTML) statt der Datei; mit diesem Header nicht
  const get = () => fetch(u.href, { headers: { "ngrok-skip-browser-warning": "1" }, credentials: "same-origin", cache: "no-store" });
  e.respondWith(
    get()
      .then((r) => {
        const html = (r.headers.get("content-type") || "").includes("text/html");
        if (r.ok && (doc || !html)) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(doc ? "/" : e.request, copy)); }
        if (r.ok && html && !doc) throw new Error("unerwartetes HTML");
        return r;
      })
      .catch(() => caches.match(doc ? "/" : e.request).then((m) => m || caches.match("/")))
  );
});

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(
    self.registration.showNotification(d.title || "mintos", {
      body: d.body || "",
      tag: d.tag,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { cid: d.cid },
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const cid = e.notification.data && e.notification.data.cid;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
      const c = cs[0];
      if (c) { if (cid) c.postMessage({ cid }); return c.focus(); }
      return self.clients.openWindow(cid ? "/#c=" + cid : "/");
    })
  );
});
