// Direktnachrichten zwischen angemeldeten Personen (nur Text, kein KI-Zugriff).
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, chmodSync } from "node:fs";
import { randomBytes } from "node:crypto";

const MAX_TEXT = 4000;
const KEEP = 500;
const ID = /^[a-z0-9_-]{1,30}$/;

export function createDm({ botDir, send, readJsonBody, webProfiles, hubFor, notify, log }) {
  const dir = join(botDir, "web-dm");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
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
      return { id: q.id, name: q.name, last: last ? { text: last.text.slice(0, 80), ts: last.ts, mine: last.from === me } : null, unread: unreadOf(d, me) };
    }).sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0) || a.name.localeCompare(b.name));
  }
  const total = (me) => list(me).reduce((n, x) => n + x.unread, 0);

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
    if (p === "/api/dm/send" && req.method === "POST") {
      const b = await readJsonBody(req);
      const o = other(b.to);
      const text = String(b.text ?? "").replace(/\r\n/g, "\n").trim();
      if (!o) return send(res, 404, { error: "Person nicht gefunden" });
      if (!text) return send(res, 400, { error: "Leere Nachricht" });
      if (text.length > MAX_TEXT) return send(res, 400, { error: `Höchstens ${MAX_TEXT} Zeichen` });
      const recent = (sent.get(me.id) ?? []).filter((t) => Date.now() - t < 60000);
      if (recent.length >= 30) return send(res, 429, { error: "Zu viele Nachrichten, bitte kurz warten" });
      recent.push(Date.now());
      sent.set(me.id, recent);
      const k = pairId(me.id, o.id), d = load(k);
      const m = { id: `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`, from: me.id, text, ts: Date.now() };
      d.msgs.push(m);
      if (d.msgs.length > KEEP) d.msgs = d.msgs.slice(-KEEP);
      d.read[me.id] = m.ts;
      save(k);
      emitTo(me.id, "dm", { with: o.id, msg: m });
      emitTo(o.id, "dm", { with: me.id, msg: m });
      emitTo(o.id, "dmunread", { total: total(o.id) });
      Promise.resolve(notify(o.id, me.name, text, `dm-${me.id}`)).catch(() => {});
      return send(res, 200, { ok: true, msg: m });
    }
    return send(res, 404, { error: "unbekannt" });
  }
  return { handle, total };
}
