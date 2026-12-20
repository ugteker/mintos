// Einrichtungsseite (Wizard): schreibt nur Konfiguration (profiles.json, .env der Person, config.json), nie über die KI.
// Zugangsdaten werden nie zurückgegeben; Verbindungstests laufen vor dem Speichern.
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, realpathSync, renameSync, copyFileSync, mkdirSync } from "node:fs";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve, sep, basename } from "node:path";

const HOME = homedir();
const BOT_DIR = join(HOME, "bot");
const PROFILE_FILE = join(BOT_DIR, "profiles.json");
const GLOBAL_ENV = join(BOT_DIR, ".env");
const PYTHON = join(HOME, "voice", "venv", "bin", "python3");
const VAR = /^[A-Z0-9_]+$/;

const PROVIDERS = {
  gmail: { name: "Gmail", imap: "imap.gmail.com", smtp: "smtp.gmail.com", hint: "Google-Konto → Sicherheit → Bestätigung in zwei Schritten → App-Passwörter. Das normale Passwort funktioniert nicht." },
  icloud: { name: "iCloud", imap: "imap.mail.me.com", smtp: "smtp.mail.me.com", hint: "appleid.apple.com → Anmeldung und Sicherheit → App-spezifische Passwörter." },
  outlook: { name: "Outlook", imap: "outlook.office365.com", smtp: "smtp.office365.com", hint: "Microsoft-Konto → Sicherheit → App-Kennwörter (Bestätigung in zwei Schritten nötig)." },
  gmx: { name: "GMX", imap: "imap.gmx.net", smtp: "mail.gmx.net", hint: "GMX → Einstellungen → POP3/IMAP-Abruf erlauben, ggf. Anwendungspasswort." },
  webde: { name: "WEB.DE", imap: "imap.web.de", smtp: "smtp.web.de", hint: "WEB.DE → Einstellungen → POP3/IMAP-Abruf erlauben." },
  other: { name: "Anderer Anbieter", imap: "", smtp: "", hint: "IMAP- und SMTP-Server (SSL) deines Anbieters eintragen." },
};

const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return d; } };
const clean = (s, n = 200) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, n);

function parseEnv(file) {
  const out = {};
  try {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) out[m[1]] = m[2];
    }
  } catch { /* keine Datei */ }
  return out;
}

// Zeilen setzen oder entfernen (Wert null), Rest der Datei bleibt unverändert; Sicherung einmalig
function editEnv(file, changes) {
  let lines = [];
  try { lines = readFileSync(file, "utf8").split("\n"); } catch { /* neu */ }
  if (existsSync(file) && !existsSync(`${file}.bak-pre-setup`)) copyFileSync(file, `${file}.bak-pre-setup`);
  const done = new Set();
  const out = [];
  for (const line of lines) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (m && m[1] in changes) {
      done.add(m[1]);
      if (changes[m[1]] !== null) out.push(`${m[1]}=${changes[m[1]]}`);
    } else out.push(line);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  for (const [k, v] of Object.entries(changes)) if (v !== null && !done.has(k)) out.push(`${k}=${v}`);
  writeFileSync(`${file}.tmp`, out.join("\n") + "\n", { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

function saveProfiles(all) {
  if (existsSync(PROFILE_FILE) && !existsSync(`${PROFILE_FILE}.bak-pre-setup`)) copyFileSync(PROFILE_FILE, `${PROFILE_FILE}.bak-pre-setup`);
  writeFileSync(`${PROFILE_FILE}.tmp`, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
  renameSync(`${PROFILE_FILE}.tmp`, PROFILE_FILE);
}

const run = (args, input) => new Promise((ok) => {
  const p = execFile(PYTHON, args, { timeout: 40000, maxBuffer: 1 << 20 }, (e, out) => {
    try { ok(JSON.parse(out)); } catch { ok({ ok: false, fehler: e ? "Test nicht möglich" : "Ungültige Antwort" }); }
  });
  p.stdin.end(JSON.stringify(input));
});

const hostOk = (h) => /^[A-Za-z0-9.\-]{3,120}$/.test(h);
const httpUrl = (u) => { try { const x = new URL(String(u)); return /^https?:$/.test(x.protocol) && !x.username && !x.password ? x : null; } catch { return null; } };

const slug = (s) => String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 20);

export function createSetup(ctx) {
  const { tunnel, send, readJsonBody, profDir, createPairCode, QRCode, publicUrl, isFull, log } = ctx;
  const config = () => readJson(join(BOT_DIR, "config.json"), {});

  const ACC_ID = /^[a-z0-9_-]{1,20}$/;
  // Konten des Profils; das Hauptkonto nutzt MAIL_USER/MAIL_APP_PASSWORD und die Server aus der .env
  const mailList = (prof, penv) => {
    const l = [];
    if (prof.mail && VAR.test(prof.mail.user ?? "") && VAR.test(prof.mail.password ?? "")) {
      l.push({ id: "main", label: prof.mail.label || "Hauptkonto", user_var: prof.mail.user, pw_var: prof.mail.password, imap_host: penv.MAIL_IMAP_HOST || "imap.gmail.com", smtp_host: penv.MAIL_SMTP_HOST || "smtp.gmail.com", from_addr: prof.mail.from_addr });
    }
    for (const a of Array.isArray(prof.mail?.accounts) ? prof.mail.accounts : []) if (ACC_ID.test(a?.id ?? "")) l.push(a);
    return l.map((a) => ({ id: a.id, label: a.label || a.id, user_var: a.user_var, pw_var: a.pw_var, imap_host: a.imap_host, smtp_host: a.smtp_host, from_addr: a.from_addr || "", login: penv[a.user_var] ?? "", on: !!(penv[a.user_var] && penv[a.pw_var]) }));
  };
  const calVars = (prof) => (Array.isArray(prof.mail?.calendar) ? prof.mail.calendar : prof.mail?.calendar ? [prof.mail.calendar] : []).filter((v) => VAR.test(v));

  function stateOf(prof, all) {
    const P = profDir(prof.keys?.[0] ?? `wb:${prof.id}`);
    const penv = parseEnv(P.env);
    const owner = prof.role === "owner";
    const mails = mailList(prof, penv);
    const mailOn = mails.some((a) => a.on);
    const cals = calVars(prof).filter((v) => penv[v]);
    const homeOk = !!prof.home && existsSync(prof.home);
    const genv = parseEnv(GLOBAL_ENV);
    return {
      me: { id: prof.id, name: prof.name, role: prof.role, setupDone: !!prof.setup_done },
      steps: [
        { id: "mail", icon: "📧", title: "E-Mail", desc: mailOn ? `${mails.filter((a) => a.on).length} Konto(en) verbunden` : "Postfächer lesen und Mails senden", done: mailOn },
        { id: "calendar", icon: "📅", title: "Kalender", desc: cals.length ? `${cals.length} Kalender` : "Termine per iCal-Adresse", done: cals.length > 0 },
        { id: "files", icon: "📁", title: "Dateien", desc: homeOk ? prof.home : "Arbeitsordner und sensible Ordner", done: homeOk },
        { id: "photos", icon: "🖼️", title: "Fotos (Immich)", desc: penv.IMMICH_API_KEY ? "Verbunden" : "Bildersuche in Immich", done: !!penv.IMMICH_API_KEY },
        ...(owner ? [{ id: "home", icon: "🏠", title: "Smart Home", desc: genv.HA_TOKEN ? "Home Assistant verbunden" : "Home Assistant (nur lesend)", done: !!genv.HA_TOKEN }] : []),
        ...(owner ? [{ id: "tunnel", icon: "🌐", title: "Fernzugriff (ngrok)", desc: tunnel.state().running ? tunnel.state().url : tunnel.state().enabled ? "Wird gestartet …" : "Optional: App über eine öffentliche Adresse erreichen", done: tunnel.state().running }] : []),
        ...(owner ? [{ id: "people", icon: "👥", title: "Personen", desc: `${all.length} Profile`, done: all.length > 1 }] : []),
      ],
      tunnel: owner ? tunnel.state() : undefined,
      people: owner ? all.map((q) => ({ id: q.id, name: q.name, role: q.role, web: !!q.keys?.some((k) => k.startsWith("wb:")) })) : undefined,
      providers: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { name: v.name, hint: v.hint, custom: k === "other" }])),
      mails: mails.map(({ user_var, pw_var, ...a }) => a),
      calendars: calVars(prof).map((v) => ({ id: v, name: v.replace(/^CAL_ICAL_URL_?/, "") || "Standard", on: !!penv[v] })),
      files: { home: prof.home ?? "", sensitive: prof.sensitive ?? [], exclude: prof.index_exclude ?? [], canChangeHome: owner },
    };
  }

  const roots = () => (config().browse_roots ?? ["/mnt"]).map((r) => resolve(r));
  const never = (all, selfId) => [
    join(HOME, "bot"), join(HOME, ".ssh"), join(HOME, ".copilot"), join(HOME, ".config"), join(HOME, "profile"),
    ...(config().never ?? []),
    ...all.filter((q) => q.id !== selfId && q.home).map((q) => q.home),
  ].map((p) => resolve(p));
  const under = (p, base) => p === base || p.startsWith(base + sep);

  function checkHome(path, all, selfId) {
    let real;
    try { real = realpathSync(resolve(String(path))); } catch { return "Ordner nicht gefunden"; }
    if (!statSync(real).isDirectory()) return "Kein Ordner";
    if (!roots().some((r) => under(real, r))) return "Dieser Ordner liegt außerhalb der erlaubten Bereiche";
    const bad = never(all, selfId).find((n) => under(real, n) || under(n, real));
    if (bad) return "Dieser Ordner ist gesperrt oder gehört zu einem anderen Profil";
    return null;
  }

  async function handle(p, req, res, prof, sess) {
    const owner = prof.role === "owner";
    const full = isFull(prof);
    if (!full) return send(res, 403, { error: "Nicht erlaubt" });
    const all = readJson(PROFILE_FILE, []);
    const mine = all.find((q) => q.id === prof.id);
    if (!mine) return send(res, 404, { error: "Profil nicht gefunden" });
    const P = profDir(prof.keys?.[0] ?? `wb:${prof.id}`);
    const post = req.method === "POST";

    if (p === "/api/setup/state") return send(res, 200, stateOf(mine, all));

    if (p === "/api/setup/browse") {
      if (!owner) return send(res, 403, { error: "Nur der Besitzer wählt Ordner aus" });
      const u = new URL(req.url, "http://x");
      let dir = u.searchParams.get("path");
      if (!dir) return send(res, 200, { path: "", dirs: roots().filter((r) => existsSync(r)).map((r) => ({ name: r, path: r })) });
      let real;
      try { real = realpathSync(resolve(dir)); } catch { return send(res, 404, { error: "Ordner nicht gefunden" }); }
      if (!roots().some((r) => under(real, r))) return send(res, 403, { error: "Nicht erlaubt" });
      const blocked = never(all, prof.id);
      const dirs = [];
      for (const e of readdirSync(real, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith(".") || /^(#recycle|\$RECYCLE\.BIN|System Volume Information)$/i.test(e.name)) continue;
        const full2 = join(real, e.name);
        if (blocked.some((n) => under(full2, n))) continue;
        dirs.push({ name: e.name, path: full2 });
        if (dirs.length >= 300) break;
      }
      dirs.sort((a, b) => a.name.localeCompare(b.name, "de"));
      const parent = roots().includes(real) ? "" : resolve(real, "..");
      return send(res, 200, { path: real, parent, dirs });
    }

    if (!post) return send(res, 404, { error: "unbekannt" });
    const b = await readJsonBody(req);

    if (p === "/api/setup/mail") {
      const penv = parseEnv(P.env);
      const list = mailList(mine, penv);
      const existing = b.id ? list.find((x) => x.id === b.id) : null;
      if (b.id && !existing) return send(res, 404, { error: "Konto unbekannt" });
      const provider = PROVIDERS[b.provider] ? b.provider : "other";
      const label = clean(b.label, 40) || existing?.label || (provider === "other" ? "Konto" : PROVIDERS[provider].name);
      const user = clean(b.user, 120);
      let password = clean(b.password, 120).replace(/\s+/g, "");
      if (!password && existing) password = penv[existing.pw_var] ?? "";
      const imap = provider === "other" ? clean(b.imap, 120).toLowerCase() : PROVIDERS[provider].imap;
      const smtp = provider === "other" ? clean(b.smtp, 120).toLowerCase() : PROVIDERS[provider].smtp;
      const from = clean(b.from, 120);
      if (!user) return send(res, 400, { error: "Bitte Benutzername bzw. Adresse eintragen" });
      if (provider !== "other" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) return send(res, 400, { error: "Bitte eine gültige Adresse eintragen" });
      if (from && !/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(from)) return send(res, 400, { error: "Absenderadresse ungültig" });
      if (!password) return send(res, 400, { error: "Bitte das Passwort eintragen" });
      if (!hostOk(imap) || !hostOk(smtp)) return send(res, 400, { error: "Bitte IMAP- und SMTP-Server eintragen" });
      if (!existing && list.length >= 6) return send(res, 400, { error: "Höchstens 6 Konten" });
      const t = await run([join(BOT_DIR, "setup_test.py")], { aktion: "imap", host: imap, smtp_host: smtp, user, password });
      if (!t.ok) return send(res, 400, { error: `Anmeldung fehlgeschlagen: ${String(t.fehler ?? "").slice(0, 160)}` });
      if (!existing && !list.length) {
        editEnv(P.env, { MAIL_USER: user, MAIL_APP_PASSWORD: password, MAIL_IMAP_HOST: imap, MAIL_SMTP_HOST: smtp });
        mine.mail = { ...(mine.mail ?? {}), user: "MAIL_USER", password: "MAIL_APP_PASSWORD", label, calendar: mine.mail?.calendar ?? [], accounts: mine.mail?.accounts ?? [] };
        if (from) mine.mail.from_addr = from;
      } else if (existing?.id === "main") {
        editEnv(P.env, { MAIL_USER: user, MAIL_APP_PASSWORD: password, MAIL_IMAP_HOST: imap, MAIL_SMTP_HOST: smtp });
        mine.mail.label = label;
        if (from) mine.mail.from_addr = from; else delete mine.mail.from_addr;
      } else {
        let id = existing?.id;
        if (!id) { id = slug(label).replace(/_/g, "-").slice(0, 20) || "konto"; let n = 2; const base = id; while (list.some((x) => x.id === id)) id = `${base.slice(0, 16)}-${n++}`; }
        const tag = id.toUpperCase().replace(/[^A-Z0-9]/g, "_");
        editEnv(P.env, { [`MAIL_${tag}_USER`]: user, [`MAIL_${tag}_PASSWORD`]: password });
        const acc = { id, label, user_var: `MAIL_${tag}_USER`, pw_var: `MAIL_${tag}_PASSWORD`, imap_host: imap, smtp_host: smtp, ...(from ? { from_addr: from } : {}) };
        const accs = Array.isArray(mine.mail?.accounts) ? mine.mail.accounts.filter((x) => x.id !== id) : [];
        mine.mail = { ...(mine.mail ?? {}), accounts: [...accs, acc] };
      }
      saveProfiles(all);
      log("Einrichtung: Postfach gespeichert für", prof.id);
      return send(res, 200, { ok: true, state: stateOf(mine, all) });
    }

    if (p === "/api/setup/mail/remove") {
      const penv = parseEnv(P.env);
      const acc = mailList(mine, penv).find((x) => x.id === b.id);
      if (!acc) return send(res, 404, { error: "Konto unbekannt" });
      if (acc.id === "main") {
        editEnv(P.env, { MAIL_USER: null, MAIL_APP_PASSWORD: null, MAIL_IMAP_HOST: null, MAIL_SMTP_HOST: null });
        delete mine.mail.user; delete mine.mail.password; delete mine.mail.label;
      } else {
        editEnv(P.env, { [acc.user_var]: null, [acc.pw_var]: null });
        mine.mail.accounts = (mine.mail.accounts ?? []).filter((x) => x.id !== acc.id);
      }
      saveProfiles(all);
      return send(res, 200, { ok: true, state: stateOf(mine, all) });
    }

    if (p === "/api/setup/calendar") {
      const name = slug(b.name) || "kalender";
      const url = httpUrl(b.url);
      if (!url || url.protocol !== "https:") return send(res, 400, { error: "Bitte die geheime iCal-Adresse (https) eintragen" });
      const varName = `CAL_ICAL_URL_${name.toUpperCase()}`;
      const list = calVars(mine);
      if (list.length >= 10 && !list.includes(varName)) return send(res, 400, { error: "Höchstens 10 Kalender" });
      let text = "";
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: "follow" });
        text = (await r.text()).slice(0, 4000);
      } catch { return send(res, 400, { error: "Adresse nicht erreichbar" }); }
      if (!text.includes("BEGIN:VCALENDAR")) return send(res, 400, { error: "Das ist keine iCal-Adresse (BEGIN:VCALENDAR fehlt)" });
      editEnv(P.env, { [varName]: url.toString() });
      mine.mail = { ...(mine.mail ?? { user: "MAIL_USER", password: "MAIL_APP_PASSWORD" }), calendar: [...new Set([...list, varName])] };
      saveProfiles(all);
      return send(res, 200, { ok: true, state: stateOf(mine, all) });
    }

    if (p === "/api/setup/calendar/remove") {
      const v = clean(b.id, 80);
      if (!VAR.test(v) || !calVars(mine).includes(v)) return send(res, 404, { error: "Kalender nicht gefunden" });
      editEnv(P.env, { [v]: null });
      mine.mail.calendar = calVars(mine).filter((x) => x !== v);
      saveProfiles(all);
      return send(res, 200, { ok: true, state: stateOf(mine, all) });
    }

    if (p === "/api/setup/files") {
      if (b.home !== undefined && clean(b.home) !== (mine.home ?? "")) {
        if (!owner) return send(res, 403, { error: "Den Arbeitsordner legt der Besitzer fest" });
        const err = checkHome(b.home, all, prof.id);
        if (err) return send(res, 400, { error: err });
        mine.home = realpathSync(resolve(String(b.home)));
      }
      const list = (v) => (Array.isArray(v) ? v : String(v ?? "").split(/[\n,]/)).map((x) => clean(x, 80)).filter((x) => x && !/[\\/]/.test(x) && x !== "..").slice(0, 40);
      if (b.sensitive !== undefined) mine.sensitive = list(b.sensitive);
      if (b.exclude !== undefined) mine.index_exclude = list(b.exclude);
      saveProfiles(all);
      return send(res, 200, { ok: true, state: stateOf(mine, all) });
    }

    if (p === "/api/setup/photos") {
      const url = httpUrl(b.url || "http://127.0.0.1:2283");
      const key = clean(b.key, 200);
      if (!url) return send(res, 400, { error: "Bitte die Adresse von Immich eintragen (http://…)" });
      if (!key) return send(res, 400, { error: "Bitte den API-Schlüssel eintragen" });
      try {
        const r = await fetch(new URL("/api/users/me", url), { headers: { "x-api-key": key }, signal: AbortSignal.timeout(10000) });
        if (!r.ok) return send(res, 400, { error: r.status === 401 ? "Schlüssel wurde abgelehnt" : `Immich antwortet mit ${r.status}` });
      } catch { return send(res, 400, { error: "Immich nicht erreichbar" }); }
      editEnv(P.env, { IMMICH_URL: url.origin, IMMICH_API_KEY: key });
      return send(res, 200, { ok: true, state: stateOf(mine, all) });
    }

    if (p === "/api/setup/home") {
      if (!owner) return send(res, 403, { error: "Nur der Besitzer" });
      const url = httpUrl(b.url || "http://127.0.0.1:8123");
      const token = clean(b.token, 600);
      if (!url || !token) return send(res, 400, { error: "Adresse und Zugriffstoken eintragen" });
      try {
        const r = await fetch(new URL("/api/", url), { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) });
        if (!r.ok) return send(res, 400, { error: r.status === 401 ? "Token wurde abgelehnt" : `Home Assistant antwortet mit ${r.status}` });
      } catch { return send(res, 400, { error: "Home Assistant nicht erreichbar" }); }
      editEnv(GLOBAL_ENV, { HA_URL: url.origin, HA_TOKEN: token });
      return send(res, 200, { ok: true, restart: true, state: stateOf(mine, all) });
    }

    if (p === "/api/setup/tunnel") {
      if (!owner) return send(res, 403, { error: "Nur der Besitzer" });
      const token = clean(b.token, 200);
      const domain = clean(b.domain, 120);
      if (token && !/^[\w-]{20,200}$/.test(token)) return send(res, 400, { error: "Das Authtoken sieht ungültig aus" });
      if (domain && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain.replace(/^https?:\/\//, ""))) return send(res, 400, { error: "Ungültige Domain" });
      if (b.enabled && !token && !tunnel.state().hasToken) return send(res, 400, { error: "Bitte zuerst das ngrok-Authtoken eintragen" });
      try {
        await tunnel.configure({ token, domain: b.domain === undefined ? undefined : domain, enabled: b.enabled });
      } catch (e) { return send(res, 500, { error: `ngrok: ${clean(e?.message, 150)}` }); }
      const st = tunnel.state();
      if (b.enabled && !st.running) return send(res, 200, { ok: true, warn: st.error || "Tunnel startet noch – gleich noch einmal prüfen", state: stateOf(mine, all) });
      log("Einrichtung: Fernzugriff", b.enabled ? "an" : "aus");
      return send(res, 200, { ok: true, state: stateOf(mine, all) });
    }

    if (p === "/api/setup/person") {
      if (!owner) return send(res, 403, { error: "Nur der Besitzer" });
      const name = clean(b.name, 40).replace(/\s+/g, " ");
      const id = slug(name);
      if (!name || id.length < 2) return send(res, 400, { error: "Bitte einen Namen eintragen" });
      if (all.some((q) => q.id === id)) return send(res, 400, { error: "Diese Person gibt es schon" });
      all.push({ id, name, role: "full", default_channel: `wb:${id}`, keys: [`wb:${id}`], sensitive: [], index_exclude: [] });
      saveProfiles(all);
      profDir(`wb:${id}`);
      log("Einrichtung: Person angelegt", id);
      return send(res, 200, { ok: true, id, state: stateOf(mine, all) });
    }

    if (p === "/api/setup/pair") {
      if (!owner) return send(res, 403, { error: "Nur der Besitzer" });
      const t = all.find((q) => q.id === clean(b.id, 30));
      if (!t || !t.keys?.some((k) => k.startsWith("wb:"))) return send(res, 404, { error: "Person nicht gefunden" });
      const base = /^https?:\/\/[\w.\-:\[\]]+$/.test(String(b.origin ?? "")) ? b.origin : publicUrl;
      const link = `${base}/#pair=${createPairCode(t.id)}`;
      const svg = await QRCode.toString(link, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } });
      return send(res, 200, { link, svg, name: t.name });
    }

    if (p === "/api/setup/finish") {
      mine.setup_done = true;
      saveProfiles(all);
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: "unbekannt" });
  }

  // Selbstanlage (nur Heimnetz, Aufruf aus web.mjs): das erste Profil wird Besitzer, alle weiteren "full"
  function ownerExists() { return readJson(PROFILE_FILE, []).some((q) => q.role === "owner"); }
  function signup(rawName) {
    const name = clean(rawName, 40).replace(/\s+/g, " ");
    const id = slug(name);
    if (!name || id.length < 2) return { error: "Bitte einen Namen eintragen" };
    const all = readJson(PROFILE_FILE, []);
    if (all.some((q) => q.id === id)) return { error: "Diesen Namen gibt es schon, bitte einen anderen wählen" };
    const first = !all.some((q) => q.role === "owner");
    all.push({ id, name, role: first ? "owner" : "full", default_channel: `wb:${id}`, keys: [`wb:${id}`], sensitive: [], index_exclude: [] });
    saveProfiles(all);
    profDir(`wb:${id}`);
    log("Selbstanlage: Profil angelegt", id, first ? "(Besitzer)" : "");
    return { ok: true, id, owner: first };
  }
  return { handle, signup, ownerExists };
}
