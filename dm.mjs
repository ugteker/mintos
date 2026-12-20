// Direktnachrichten zwischen angemeldeten Personen (nur Text, kein KI-Zugriff).
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, chmodSync, createWriteStream, unlinkSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";

const MAX_TEXT = 4000;
const KEEP = 500;
const ID = /^[a-z0-9_-]{1,30}$/;
const AI = /^@(mintos|ki|assistent)\b[\s,:]*([\s\S]*)$/i;
const FID = /^\d{10,}-[\w.\-]{1,80}$/;

export function createDm({ botDir, send, readJsonBody, webProfiles, hubFor, notify, log, serveFile, maxUpload, mimeOf, safeName, canUpload, ai }) {
  const dir = join(botDir, "web-dm");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const fdir = (k) => { const d = join(dir, "files", k); mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
  const cache = new Map();
  const sent = new Map();

  const pairId = (a, b) => [a, b].sort().join("__");
  const file = (k) => join(dir, `${k}.json`);
  function load(k) {
    if (cache.has(k)) return cache.get(k);
    let d = { msgs: [], read: {} };
    try { if (existsSync(file(k))) d = { msgs: [], read: {}, ...JSON.parse(readFileSync(file(k), "utf8")) }; } catch (e) { log("DM lesen:", e?.message ?? e); }
    cache.set(k, d);
    return d;
  }
  function save(k) {
    try {
      const f = file(k);
      writeFileSync(`${f}.tmp`, JSON.stringify(cache.get(k)), { mode: 0o600 });
      renameSync(`${f}.tmp`, f);
      chmodSync(f, 0o600);
    } catch (e) { log("DM speichern:", e?.message ?? e); }
  }
  const emitTo = (pid, event, data) => {
    const h = hubFor(pid);
    if (!h) return;
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of h.clients) { try { c.res.write(chunk); } catch { /* Verbindung weg */ } }
  };
  const unreadOf = (d, me) => d.msgs.filter((m) => m.from !== me && m.ts > (d.read[me] ?? 0)).length;

  function list(me) {
    return webProfiles().filter((q) => q.id !== me).map((q) => {
      const d = load(pairId(me, q.id));
      const last = d.msgs[d.msgs.length - 1];
      return { id: q.id, name: q.name, last: last ? { text: last.text ? last.text.slice(0, 80) : "📎 Datei", ts: last.ts, mine: last.from === me } : null, unread: unreadOf(d, me) };
    }).sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0) || a.name.localeCompare(b.name));
  }
  const total = (me) => list(me).reduce((n, x) => n + x.unread, 0);

  const aiSent = new Map();
  function postAi(k, me, o, text) {
    const d = load(k);
    const m = { id: `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`, from: "mintos", via: me.id, text: String(text).slice(0, 8000), ts: Date.now() };
    d.msgs.push(m);
    if (d.msgs.length > KEEP) d.msgs = d.msgs.slice(-KEEP);
    d.read[me.id] = m.ts;
    save(k);
    emitTo(me.id, "dm", { with: o.id, msg: m });
    emitTo(o.id, "dm", { with: me.id, msg: m });
    emitTo(o.id, "dmunread", { total: total(o.id) });
    Promise.resolve(notify(o.id, "mintos", m.text, `dm-${me.id}`)).catch(() => {});
  }
  async function runAi(me, o, k, question) {
    const recent = (aiSent.get(me.id) ?? []).filter((x) => Date.now() - x < 3600000);
    if (recent.length >= 10) return postAi(k, me, o, "Zu viele KI-Aufrufe in der letzten Stunde, bitte später erneut.");
    recent.push(Date.now());
    aiSent.set(me.id, recent);
    const names = { [me.id]: me.name, [o.id]: o.name };
    const history = load(k).msgs.slice(-21, -1).map((x) => `${x.from === "mintos" ? "mintos" : names[x.from] ?? x.from}: ${(x.text || "[Datei]").slice(0, 500)}`).join("\n");
    const state = (s, extra = {}) => emitTo(me.id, "dmai", { with: o.id, state: s, ...extra });
    try {
      await ai({ me, other: o, question, history, reply: (txt) => postAi(k, me, o, txt), state });
    } catch (e) {
      log("DM-KI:", e?.message ?? e);
      postAi(k, me, o, "Die KI konnte nicht antworten.");
    } finally { state("done"); }
  }

  async function handle(p, req, res, url, me) {
    const peers = webProfiles();
    const other = (v) => peers.find((q) => q.id === String(v ?? "") && q.id !== me.id && ID.test(q.id));
    if (p === "/api/dm/list") return send(res, 200, { people: list(me.id) });
    if (p === "/api/dm/history") {
      const o = other(url.searchParams.get("with"));
      if (!o) return send(res, 404, { error: "Person nicht gefunden" });
      const k = pairId(me.id, o.id), d = load(k);
      const prev = d.read[o.id] ?? 0;
      return send(res, 200, { with: o.id, name: o.name, messages: d.msgs.slice(-200), readByOther: prev });
    }
    if (p === "/api/dm/read" && req.method === "POST") {
      const b = await readJsonBody(req);
      const o = other(b.with);
      if (!o) return send(res, 404, { error: "Person nicht gefunden" });
      const k = pairId(me.id, o.id), d = load(k);
      const last = d.msgs[d.msgs.length - 1];
      if (last && (d.read[me.id] ?? 0) < last.ts) {
        d.read[me.id] = last.ts;
        save(k);
        emitTo(o.id, "dmread", { with: me.id, ts: d.read[me.id] });
        emitTo(me.id, "dmunread", { total: total(me.id) });
      }
      return send(res, 200, { ok: true });
    }
    if (p === "/api/dm/upload" && req.method === "POST") {
      const o = other(url.searchParams.get("with"));
      if (!o) return send(res, 404, { error: "Person nicht gefunden" });
      if (!canUpload(me.id)) return send(res, 403, { error: "Dateien sind für dieses Profil nicht freigegeben" });
      if (Number(req.headers["content-length"] ?? 0) > maxUpload) return send(res, 413, { error: "Datei zu groß" });
      const name = `${Date.now()}-${safeName(url.searchParams.get("name"))}`;
      const dest = join(fdir(pairId(me.id, o.id)), name);
      let n = 0, tooBig = false;
      const out = createWriteStream(dest, { mode: 0o600 });
      req.on("data", (c) => { n += c.length; if (n > maxUpload && !tooBig) { tooBig = true; req.destroy(); out.destroy(); } });
      req.pipe(out);
      out.on("finish", () => send(res, 200, { id: name, name: name.replace(/^\d+-/, ""), mime: mimeOf(name), size: n }));
      const bad = () => { try { unlinkSync(dest); } catch { /* ignorieren */ } };
      req.on("error", bad); out.on("error", bad); req.on("close", () => { if (tooBig) bad(); });
      return;
    }
    if (p === "/api/dm/file") {
      const o = other(url.searchParams.get("with"));
      const n = String(url.searchParams.get("n") ?? "");
      if (!o || !FID.test(n)) return send(res, 404, { error: "nicht gefunden" });
      const file = join(fdir(pairId(me.id, o.id)), n);
      if (!existsSync(file) || !statSync(file).isFile()) return send(res, 404, { error: "nicht gefunden" });
      return serveFile(req, res, url, file, n);
    }
    if (p === "/api/dm/send" && req.method === "POST") {
      const b = await readJsonBody(req);
      const o = other(b.to);
      const text = String(b.text ?? "").replace(/\r\n/g, "\n").trim();
      if (!o) return send(res, 404, { error: "Person nicht gefunden" });
      const k0 = o ? pairId(me.id, o.id) : "";
      const files = (Array.isArray(b.files) ? b.files : []).map(String).filter((f) => FID.test(f) && existsSync(join(fdir(k0), f))).slice(0, 10)
        .map((f) => ({ name: f, mime: mimeOf(f), size: statSync(join(fdir(k0), f)).size }));
      if (!text && !files.length) return send(res, 400, { error: "Leere Nachricht" });
      if (text.length > MAX_TEXT) return send(res, 400, { error: `Höchstens ${MAX_TEXT} Zeichen` });
      const recent = (sent.get(me.id) ?? []).filter((t) => Date.now() - t < 60000);
      if (recent.length >= 30) return send(res, 429, { error: "Zu viele Nachrichten, bitte kurz warten" });
      recent.push(Date.now());
      sent.set(me.id, recent);
      const k = pairId(me.id, o.id), d = load(k);
      const m = { id: `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`, from: me.id, text, ts: Date.now(), ...(files.length ? { files } : {}) };
      d.msgs.push(m);
      if (d.msgs.length > KEEP) d.msgs = d.msgs.slice(-KEEP);
      d.read[me.id] = m.ts;
      save(k);
      emitTo(me.id, "dm", { with: o.id, msg: m });
      emitTo(o.id, "dm", { with: me.id, msg: m });
      emitTo(o.id, "dmunread", { total: total(o.id) });
      Promise.resolve(notify(o.id, me.name, text || "📎 Datei", `dm-${me.id}`)).catch(() => {});
      const am = ai && text.match(AI);
      if (am) runAi(me, o, k, am[2].trim() || "Antworte auf den bisherigen Chat.");
      return send(res, 200, { ok: true, msg: m });
    }
    return send(res, 404, { error: "unbekannt" });
  }
  return { handle, total };
}
