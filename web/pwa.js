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
