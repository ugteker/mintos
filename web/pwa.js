// Manifest per JavaScript als data:-URL einbinden: Browser laden <link rel="manifest"> ohne Cookies,
// und der ngrok-Tunnel liefert ihnen dann seine Hinweisseite statt der Datei.
(async () => {
  const toData = async (src) => {
    const b = await (await fetch(src, { credentials: "same-origin" })).blob();
    return await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(b); });
  };
  try {
    const r = await fetch("/manifest.webmanifest", { credentials: "same-origin" });
    const m = await r.json();
    m.start_url = location.origin + "/";
    m.scope = location.origin + "/";
    m.id = location.origin + "/";
    m.icons = await Promise.all((m.icons || []).map(async (i) => ({ ...i, src: await toData(i.src) })));
    const l = document.createElement("link");
    l.rel = "manifest";
    l.href = "data:application/manifest+json;charset=utf-8," + encodeURIComponent(JSON.stringify(m));
    document.head.append(l);
  } catch { /* ohne Manifest weiter */ }
})();

// Weißer Bildschirm: wenn nach kurzer Zeit weder App noch Anmeldung sichtbar ist, Hinweis mit Neu-laden-Knopf zeigen
(() => {
  const check = () => {
    const app = document.getElementById("app"), login = document.getElementById("login");
    if (!app || !login || !app.hidden || !login.hidden || document.getElementById("boot-fail")) return;
    const d = document.createElement("div");
    d.id = "boot-fail";
    d.style.cssText = "position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;background:#fff;color:#222;font:16px -apple-system,system-ui,sans-serif;z-index:99999";
    d.innerHTML = "<div style='font-size:42px'>🦉</div><div>mintos konnte nicht gestartet werden.<br>Server nicht erreichbar oder Seite veraltet.</div>";
    const b = document.createElement("button");
    b.textContent = "Neu laden";
    b.style.cssText = "padding:10px 22px;border-radius:12px;border:0;background:#2f8f6b;color:#fff;font-size:16px";
    b.onclick = async () => { try { for (const k of await caches.keys()) await caches.delete(k); for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch {} location.reload(); };
    d.append(b);
    document.body.append(d);
  };
  setTimeout(check, 6000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) setTimeout(check, 4000); });
})();
