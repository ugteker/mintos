"use strict";
// Einrichtungs-Wizard: statische Seite, schreibt nur über /api/setup/*; Zugangsdaten werden nach dem Speichern nie angezeigt.
const WZ = { state: null, first: false };
const wzHelp = {
  mail: "Du brauchst ein App-Passwort (nicht dein normales Passwort). Es gibt nur Zugriff auf Mails und lässt sich jederzeit beim Anbieter widerrufen.",
  calendar: "Die geheime iCal-Adresse findest du in den Kalender-Einstellungen deines Anbieters (Google: „Geheime Adresse im iCal-Format“).",
  files: "Der Arbeitsordner ist der Bereich, in dem der Assistent Dokumente sucht und ablegt. Sensible Ordner liest er nur mit deiner Freigabe.",
  photos: "In Immich: Kontoeinstellungen → API-Schlüssel → neuen Schlüssel erstellen.",
  tunnel: "ngrok macht die App unterwegs über eine öffentliche HTTPS-Adresse erreichbar (auch als installierte App mit Benachrichtigungen). Schutz: Kopplung per Einmal-Link, Einrichtung bleibt nur im Heimnetz. Konto und Authtoken: dashboard.ngrok.com.",
  home: "In Home Assistant: Profil → Sicherheit → Langlebige Zugriffstokens. Der Assistent liest nur, er schaltet nichts.",
  people: "Jede Person bekommt einen eigenen Bereich und ein eigenes Profil. Der Kopplungslink gilt 15 Minuten und nur einmal.",
};

function wzRoot() {
  let w = $("#wizard");
  if (!w) { w = el("div"); w.id = "wizard"; document.body.append(w); }
  w.hidden = false;
  document.body.classList.add("wz-open");
  return w;
}
function closeWizard() { const w = $("#wizard"); if (w) w.hidden = true; document.body.classList.remove("wz-open"); }
async function wzLoad() {
  const r = await api("/api/setup/state");
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Fehler");
  WZ.state = await r.json();
  return WZ.state;
}
function wzShell(title, back, body, foot) {
  const w = wzRoot();
  w.innerHTML = "";
  const head = el("div", "wz-head");
  if (back) { const b = el("button", "wz-back", "←"); b.type = "button"; b.setAttribute("aria-label", "Zurück"); b.onclick = back; head.append(b); }
  head.append(el("div", "wz-title", esc(title)));
  const x = el("button", "wz-x", "✕"); x.type = "button"; x.setAttribute("aria-label", "Schließen"); x.onclick = closeWizard; head.append(x);
  const main = el("div", "wz-main"); main.append(body);
  w.append(head, main);
  if (foot) { const f = el("div", "wz-foot"); f.append(foot); w.append(f); }
  return main;
}
const wzBtn = (label, fn, kind = "primary") => { const b = el("button", `wz-btn ${kind}`, esc(label)); b.type = "button"; b.onclick = fn; return b; };
function wzField(label, id, opts = {}) {
  const f = el("label", "wz-field");
  f.append(el("span", "", esc(label)));
  const i = opts.area ? el("textarea") : el("input");
  i.id = id; if (!opts.area) i.type = opts.type || "text";
  if (opts.value) i.value = opts.value;
  if (opts.ph) i.placeholder = opts.ph;
  i.autocomplete = "off"; i.autocapitalize = "off"; i.spellcheck = false;
  if (opts.area) i.rows = opts.rows || 3;
  f.append(i);
  if (opts.note) f.append(el("small", "", esc(opts.note)));
  return f;
}
const wzVal = (id) => ($(`#wizard #${id}`)?.value ?? "").trim();
function wzHelpBox(id) { const h = el("div", "wz-help"); h.innerHTML = `<span>💡</span><span>${esc(wzHelp[id])}</span>`; return h; }
async function wzSave(path, body, btn, ok) {
  btn.disabled = true; const old = btn.textContent; btn.textContent = "Wird geprüft …";
  try {
    const r = await post(path, body);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { toast(j.error || "Fehler"); return null; }
    if (j.state) WZ.state = j.state;
    toast(ok || "Gespeichert");
    return j;
  } catch { return null; } finally { btn.disabled = false; btn.textContent = old; }
}

// ---- Willkommen (erster Start) ----
function wzWelcome() {
  const b = el("div", "wz-welcome");
  b.append(el("div", "wz-hero", "🦉"), el("h2", "", "Willkommen!"), el("p", "", "Wie soll ich dich nennen? Mehr brauchst du nicht – alles andere ist optional und lässt sich später in den Einstellungen nachholen."));
  b.append(wzField("Dein Name", "wz-name", { value: WZ.state.me.name === "Besitzer" ? "" : WZ.state.me.name, ph: "z. B. Anna" }));
  const go = wzBtn("Weiter", async () => {
    const name = wzVal("wz-name");
    if (!name) return toast("Bitte einen Namen eintragen");
    const r = await post("/api/me/name", { name });
    if (!r.ok) return toast((await r.json().catch(() => ({}))).error || "Fehler");
    S.me.name = name; $("#greeting").textContent = greeting();
    await wzLoad(); wzHub();
  });
  const skip = wzBtn("Nur chatten – später einrichten", async () => { await post("/api/setup/finish"); S.me.setupDone = true; closeWizard(); }, "ghost");
  const foot = el("div", "wz-stack"); foot.append(go, skip);
  wzShell("Einrichtung", null, b, foot);
}

// ---- Übersicht ----
function wzHub() {
  const st = WZ.state;
  const body = el("div");
  body.append(el("p", "wz-lead", "Wähle, was der Assistent können soll. Alles ist optional."));
  const grid = el("div", "wz-grid");
  for (const s of st.steps) {
    const t = el("button", `wz-tile${s.done ? " done" : ""}`, `<span class="wz-ico">${s.icon}</span><b>${esc(s.title)}</b><small>${esc(s.desc)}</small>${s.done ? '<i class="wz-check">✓</i>' : ""}`);
    t.type = "button";
    t.onclick = () => ({ mail: wzMail, calendar: wzCalendar, files: wzFiles, photos: wzPhotos, home: wzHome, tunnel: wzTunnel, people: wzPeople }[s.id]());
    grid.append(t);
  }
  body.append(grid);
  const foot = wzBtn("Fertig", async () => { await post("/api/setup/finish"); S.me.setupDone = true; closeWizard(); toast("Einrichtung gespeichert"); });
  wzShell("Einrichtung", null, body, foot);
}
const wzBack = () => wzHub();

// ---- E-Mail ----
function wzMail() {
  const st = WZ.state;
  const body = el("div");
  body.append(wzHelpBox("mail"));
  const list = st.mails ?? [];
  for (const m of list) {
    const row = el("button", "wz-step", `<span class="wz-ic">${m.on ? "✓" : "⚠️"}</span><span><b>${esc(m.label)}</b><small>${m.on ? esc(m.login) + " · " + esc(m.imap_host) : "Passwort fehlt – antippen zum Einrichten"}</small></span>`);
    row.type = "button";
    row.onclick = () => wzMailForm(m);
    body.append(row);
  }
  const foot = el("div", "wz-stack");
  if (list.length < 6) foot.append(wzBtn(list.length ? "＋ Weiteres Konto" : "＋ Konto einrichten", () => wzMailForm(null)));
  foot.append(wzBtn(list.length ? "Fertig" : "Überspringen", wzBack, "ghost"));
  wzShell("📧 E-Mail", wzBack, body, foot);
}

function wzMailForm(acc) {
  const st = WZ.state;
  const body = el("div");
  body.append(wzHelpBox("mail"));
  const seg = el("div", "wz-providers");
  let prov = acc ? "other" : "gmail";
  const hint = el("div", "wz-hint");
  const custom = el("div");
  const draw = () => {
    seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.k === prov));
    hint.textContent = st.providers[prov].hint;
    custom.hidden = !st.providers[prov].custom;
  };
  for (const [k, v] of Object.entries(st.providers)) { const b = el("button", "", esc(v.name)); b.type = "button"; b.dataset.k = k; b.onclick = () => { prov = k; draw(); }; seg.append(b); }
  custom.append(
    wzField("IMAP-Server (SSL, Port 993)", "wz-imap", { ph: "imap.beispiel.de" }),
    wzField("SMTP-Server (SSL, Port 465)", "wz-smtp", { ph: "smtp.beispiel.de" }),
    wzField("Absenderadresse (nur nötig, wenn der Benutzername keine E-Mail-Adresse ist)", "wz-from", { type: "email", ph: "name@beispiel.de" }),
  );
  body.append(
    wzField("Bezeichnung", "wz-label", { ph: "z. B. Uni, Schule, Privat" }),
    seg, hint,
    wzField("Benutzername bzw. E-Mail-Adresse", "wz-user", { ph: "name@beispiel.de" }),
    wzField(acc?.on ? "Passwort (leer lassen = unverändert)" : "Passwort / App-Passwort", "wz-pw", { type: "password", note: "Wird nur geprüft und gespeichert, nie angezeigt." }),
    custom,
  );
  draw();
  const set = (id, v) => { const f = document.getElementById(id); if (f && v != null) f.value = v; };
  if (acc) { set("wz-label", acc.label); set("wz-user", acc.login); set("wz-imap", acc.imap_host); set("wz-smtp", acc.smtp_host); set("wz-from", acc.from_addr); }
  const save = wzBtn("Testen & speichern", async () => {
    const j = await wzSave("/api/setup/mail", { id: acc?.id, label: wzVal("wz-label"), provider: prov, user: wzVal("wz-user"), password: wzVal("wz-pw"), imap: wzVal("wz-imap"), smtp: wzVal("wz-smtp"), from: wzVal("wz-from") }, save, "Postfach verbunden");
    if (j) wzMail();
  });
  const foot = el("div", "wz-stack"); foot.append(save);
  if (acc) foot.append(wzBtn("Konto entfernen", async () => { if (!confirm("Dieses Postfach löschen?")) return; const r = await post("/api/setup/mail/remove", { id: acc.id }); if (r.ok) { await wzLoad(); wzMail(); } }, "danger"));
  foot.append(wzBtn("Zurück", () => wzMail(), "ghost"));
  wzShell(acc ? "📧 " + acc.label : "📧 Neues Konto", () => wzMail(), body, foot);
}

// ---- Kalender ----
function wzCalendar() {
  const st = WZ.state;
  const body = el("div");
  body.append(wzHelpBox("calendar"));
  for (const c of st.calendars.filter((x) => x.on)) {
    const row = el("div", "wz-row", `<span>📅 ${esc(c.name)}</span>`);
    const x = el("button", "wz-mini", "Entfernen"); x.type = "button";
    x.onclick = async () => { if (!confirm(`Kalender „${c.name}“ entfernen?`)) return; const r = await post("/api/setup/calendar/remove", { id: c.id }); const j = await r.json().catch(() => ({})); if (r.ok) { WZ.state = j.state; wzCalendar(); } else toast(j.error || "Fehler"); };
    row.append(x); body.append(row);
  }
  body.append(el("h4", "", "Kalender hinzufügen"), wzField("Name", "wz-cname", { ph: "z. B. Privat" }), wzField("Geheime iCal-Adresse", "wz-curl", { ph: "https://…/basic.ics", type: "password" }));
  const save = wzBtn("Testen & hinzufügen", async () => {
    const j = await wzSave("/api/setup/calendar", { name: wzVal("wz-cname"), url: wzVal("wz-curl") }, save, "Kalender hinzugefügt");
    if (j) wzCalendar();
  });
  const foot = el("div", "wz-stack"); foot.append(save, wzBtn("Zurück zur Übersicht", wzBack, "ghost"));
  wzShell("📅 Kalender", wzBack, body, foot);
}

// ---- Dateien ----
function wzFiles() {
  const st = WZ.state.files;
  const body = el("div");
  body.append(wzHelpBox("files"));
  const homeBox = el("div", "wz-homebox", `<span>📁</span><b>${esc(st.home || "Noch kein Ordner gewählt")}</b>`);
  body.append(el("h4", "", "Arbeitsordner"), homeBox);
  if (st.canChangeHome) { const c = wzBtn("Ordner wählen …", () => wzBrowse(st.home), "ghost"); body.append(c); }
  else body.append(el("small", "wz-note", "Der Arbeitsordner wird vom Besitzer festgelegt."));
  body.append(
    wzField("Sensible Ordner (Zugriff nur mit Freigabe)", "wz-sens", { area: true, value: st.sensitive.join("\n"), note: "Ein Ordnername pro Zeile, z. B. Finanzen" }),
    wzField("Von der Suche ausgeschlossen", "wz-excl", { area: true, value: st.exclude.join("\n"), note: "Ein Ordnername pro Zeile, z. B. Code" }),
  );
  const save = wzBtn("Speichern", async () => {
    const j = await wzSave("/api/setup/files", { sensitive: wzVal("wz-sens"), exclude: wzVal("wz-excl") }, save);
    if (j) wzHub();
  });
  const foot = el("div", "wz-stack"); foot.append(save, wzBtn("Überspringen", wzBack, "ghost"));
  wzShell("📁 Dateien", wzBack, body, foot);
}
async function wzBrowse(path) {
  const r = await api(`/api/setup/browse?path=${encodeURIComponent(path || "")}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { toast(j.error || "Fehler"); return wzFiles(); }
  const body = el("div");
  body.append(el("div", "wz-path", esc(j.path || "Laufwerke")));
  if (j.path) { const up = el("button", "wz-dir", "⬆️ Eine Ebene höher"); up.type = "button"; up.onclick = () => wzBrowse(j.parent); body.append(up); }
  for (const d of j.dirs) { const b = el("button", "wz-dir", `📁 ${esc(d.name)}`); b.type = "button"; b.onclick = () => wzBrowse(d.path); body.append(b); }
  if (!j.dirs.length) body.append(el("small", "wz-note", "Keine Unterordner"));
  const foot = el("div", "wz-stack");
  if (j.path) foot.append(wzBtn("Diesen Ordner verwenden", async function () {
    const x = await wzSave("/api/setup/files", { home: j.path }, this, "Arbeitsordner gesetzt");
    if (x) wzFiles();
  }));
  foot.append(wzBtn("Abbrechen", wzFiles, "ghost"));
  wzShell("Ordner wählen", wzFiles, body, foot);
}

// ---- Fotos ----
function wzPhotos() {
  const body = el("div");
  body.append(wzHelpBox("photos"), wzField("Adresse von Immich", "wz-iurl", { value: "http://127.0.0.1:2283" }), wzField("API-Schlüssel", "wz-ikey", { type: "password" }));
  const save = wzBtn("Testen & speichern", async () => {
    const j = await wzSave("/api/setup/photos", { url: wzVal("wz-iurl"), key: wzVal("wz-ikey") }, save, "Immich verbunden");
    if (j) wzHub();
  });
  const foot = el("div", "wz-stack"); foot.append(save, wzBtn("Überspringen", wzBack, "ghost"));
  wzShell("🖼️ Fotos", wzBack, body, foot);
}

// ---- Smart Home ----
function wzHome() {
  const body = el("div");
  body.append(wzHelpBox("home"), wzField("Adresse von Home Assistant", "wz-hurl", { value: "http://127.0.0.1:8123" }), wzField("Langlebiges Zugriffstoken", "wz-htok", { type: "password" }));
  const save = wzBtn("Testen & speichern", async () => {
    const j = await wzSave("/api/setup/home", { url: wzVal("wz-hurl"), token: wzVal("wz-htok") }, save, "Home Assistant verbunden");
    if (j) { if (j.restart) toast("Gespeichert – wirksam nach dem nächsten Neustart des Bots"); wzHub(); }
  });
  const foot = el("div", "wz-stack"); foot.append(save, wzBtn("Überspringen", wzBack, "ghost"));
  wzShell("🏠 Smart Home", wzBack, body, foot);
}

// ---- Fernzugriff (ngrok, nur Besitzer) ----
function wzTunnel() {
  const t = WZ.state.tunnel;
  const body = el("div");
  body.append(wzHelpBox("tunnel"));
  const guide = el("div", "wz-guide");
  guide.innerHTML = `<h4>So geht's – 4 Schritte</h4><ol>
    <li><b>Konto anlegen:</b> auf <b>dashboard.ngrok.com</b> kostenlos registrieren.</li>
    <li><b>Authtoken kopieren:</b> im Dashboard unter „Your Authtoken“ (Getting Started → Your Authtoken) und unten eintragen.</li>
    <li><b>Feste Adresse (empfohlen):</b> im Dashboard unter „Domains“ eine kostenlose Domain anlegen (z. B. <i>name.ngrok-free.app</i>) und unten eintragen. Ohne feste Domain ändert sich die Adresse bei jedem Neustart.</li>
    <li><b>Aktivieren:</b> Du musst in ngrok <b>nichts freigeben oder einstellen</b>. Der Bot startet ngrok selbst und leitet auf seinen internen Port <b>8081</b> (nur lokal, nur für den Tunnel). Die Fritzbox bleibt unverändert.</li></ol>
  <p class="wz-note">Danach: Kopplungslink für ein Gerät unterwegs zu Hause erzeugen („Personen“ → „Link für unterwegs (ngrok)“). Diese Einrichtungsseite bleibt über die öffentliche Adresse gesperrt.</p>`;
  if (t.running) { const d = el("details"); d.append(el("summary", "", "Anleitung anzeigen")); d.append(guide); body.append(d); } else body.append(guide);
  const status = t.running ? `🟢 Aktiv: ${t.url}` : t.enabled ? `🟡 Wird gestartet …${t.error ? " (" + t.error + ")" : ""}` : "⚪ Aus";
  body.append(el("div", "wz-homebox", `<span>🌐</span><b>${esc(status)}</b>`));
  body.append(wzField(t.hasToken ? "Authtoken (gespeichert – nur zum Ändern eintragen)" : "ngrok-Authtoken", "wz-ntok", { type: "password" }));
  body.append(wzField("Feste Domain (optional)", "wz-ndom", { value: t.domain, ph: "z. B. name.ngrok-free.app" }));
  const on = wzBtn(t.enabled ? "Speichern & neu starten" : "Aktivieren", async () => {
    const j = await wzSave("/api/setup/tunnel", { token: wzVal("wz-ntok"), domain: wzVal("wz-ndom"), enabled: true }, on, "Fernzugriff gespeichert");
    if (j) { if (j.warn) toast(j.warn); wzTunnel(); }
  });
  const foot = el("div", "wz-stack"); foot.append(on);
  if (t.enabled) foot.append(wzBtn("Ausschalten", async () => {
    const r = await post("/api/setup/tunnel", { enabled: false });
    if (r.ok) { await wzLoad(); wzTunnel(); } else toast("Fehler");
  }, "ghost"));
  foot.append(wzBtn("Zurück zur Übersicht", wzBack, "ghost"));
  let shown = body;
  if (t.running) {
    const side = el("aside", "wz-side");
    side.append(el("h4", "", "Gerät unterwegs koppeln"));
    const out = el("div", "wz-sideout", "Wird erzeugt …");
    const mk = async () => {
      out.textContent = "Wird erzeugt …";
      const r = await post("/api/setup/pair", { id: WZ.state.me.id, origin: t.url });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { out.textContent = j.error || "Fehler"; return; }
      out.innerHTML = "";
      const qr = el("div", "wz-qr"); qr.innerHTML = j.svg;
      const link = el("input"); link.readOnly = true; link.value = j.link; link.onfocus = () => link.select();
      out.append(qr, link, wzBtn("Link kopieren", () => copy(j.link).then(() => toast("Kopiert")), "ghost"), el("p", "wz-note", "Gilt nur 15 Minuten und einmal."));
    };
    side.append(out, wzBtn("Neuen Code erzeugen", mk, "ghost"));
    const wrap = el("div", "wz-two"); wrap.append(body, side);
    shown = wrap;
    mk();
  }
  wzShell("🌐 Fernzugriff", wzBack, shown, foot);
  if (t.running) document.querySelector(".wz-main")?.classList.add("wide");
}

// ---- Personen (nur Besitzer) ----
function wzPeople() {
  const st = WZ.state;
  const body = el("div");
  body.append(wzHelpBox("people"));
  for (const q of st.people) {
    const row = el("div", "wz-row", `<span>👤 ${esc(q.name)}<small> ${q.role === "owner" ? "Besitzer" : "Person"}</small></span>`);
    if (q.web && q.id !== st.me.id) { const b = el("button", "wz-mini", "Kopplungslink"); b.type = "button"; b.onclick = () => wzPair(q.id); row.append(b); }
    body.append(row);
  }
  body.append(el("h4", "", "Person hinzufügen"), wzField("Name", "wz-pname", { ph: "z. B. Max" }));
  const add = wzBtn("Anlegen & Link erzeugen", async () => {
    const j = await wzSave("/api/setup/person", { name: wzVal("wz-pname") }, add, "Person angelegt");
    if (j) wzPair(j.id);
  });
  const foot = el("div", "wz-stack"); foot.append(add, wzBtn("Zurück zur Übersicht", wzBack, "ghost"));
  wzShell("👥 Personen", wzBack, body, foot);
}
async function wzPair(id, origin) {
  const r = await post("/api/setup/pair", { id, origin: origin || location.origin });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return toast(j.error || "Fehler");
  const body = el("div", "wz-pair");
  body.append(el("p", "", `Kopplung für <b>${esc(j.name)}</b>: QR-Code scannen oder Link schicken. Gilt 15 Minuten, einmalig.`));
  const qr = el("div", "qr-box"); qr.innerHTML = j.svg; body.append(qr);
  const link = el("input"); link.readOnly = true; link.value = j.link; link.onfocus = () => link.select(); body.append(link);
  const cp = wzBtn("Link kopieren", () => copy(j.link).then(() => toast("Kopiert")), "ghost");
  const foot = el("div", "wz-stack"); foot.append(cp);
  const tu = WZ.state.tunnel;
  if (tu?.running && tu.url !== (origin || location.origin)) foot.append(wzBtn("Link für unterwegs (ngrok)", () => wzPair(id, tu.url), "ghost"));
  foot.append(wzBtn("Fertig", async () => { await wzLoad(); wzPeople(); }));
  wzShell("Kopplung", wzPeople, body, foot);
}

async function openWizard(first) {
  try { await wzLoad(); } catch (e) { return toast(e.message); }
  WZ.first = !!first;
  if (first) wzWelcome(); else wzHub();
}
