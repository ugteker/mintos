// Gemeinsame Gespräche (Räume): Direktnachrichten und Gruppen, optional mit der KI als Teilnehmer.
// Jeder Teilnehmer sieht nur Nachrichten ab seinem Startzeitpunkt (`since`); so lässt sich der Verlauf beim Hinzufügen teilen oder nicht.
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, chmodSync, createWriteStream, unlinkSync, statSync, readdirSync, rmSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";

const MAX_TEXT = 4000;
const KEEP = 500;
const MAX_MEMBERS = 8;
const MAX_GROUPS = 30;
const PID = /^[a-z0-9_-]{1,30}$/;
const RID = /^(dm|g)-[a-f0-9]{8,12}$/;
const FID = /^\d{10,}-[\w.\-]{1,80}$/;
const AI = /^@(mintos|ki|assistent)\b[\s,:]*([\s\S]*)$/i;

export function createRooms({ convsChanged = () => {}, botDir, send, readJsonBody, webProfiles, hubFor, notify, log, serveFile, maxUpload, mimeOf, safeName, canUpload, ai, convMsgs }) {
  const dir = join(botDir, "web-rooms");
  mkdirSync(join(dir, "files"), { recursive: true, mode: 0o700 });
  const rooms = new Map();
  const sent = new Map();
  const aiSent = new Map();

  const file = (id) => join(dir, `${id}.json`);
  const fdir = (id) => { const d = join(dir, "files", id); mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
  const rid = () => `${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
  const dmId = (a, b) => `dm-${createHash("sha1").update([a, b].sort().join("|")).digest("hex").slice(0, 10)}`;

  function save(r) {
    try {
      const f = file(r.id);
      writeFileSync(`${f}.tmp`, JSON.stringify(r), { mode: 0o600 });
      renameSync(`${f}.tmp`, f);
      chmodSync(f, 0o600);
    } catch (e) { log("Raum speichern:", e?.message ?? e); }
  }
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try { const r = JSON.parse(readFileSync(join(dir, f), "utf8")); if (RID.test(r.id) && r.members) rooms.set(r.id, r); } catch (e) { log("Raum lesen:", f, e?.message ?? e); }
  }

  const hiddenConv = (pid, cid) => [...rooms.values()].some((r) => r.src?.owner === pid && r.src.cid === cid && r.members[pid]);
  const people = () => webProfiles();
  const nameOf = (pid) => people().find((q) => q.id === pid)?.name ?? pid;
  const hasPerson = (pid) => people().some((q) => q.id === pid);
  const emitTo = (pid, event, data) => {
    const h = hubFor(pid);
    if (!h) return;
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of h.clients) { try { c.res.write(chunk); } catch { /* Verbindung weg */ } }
  };
  const emitMembers = (r, event, data) => { for (const pid of Object.keys(r.members)) emitTo(pid, event, data); };
  const meta = (r, extra = []) => { for (const pid of new Set([...Object.keys(r.members), ...extra])) emitTo(pid, "rmmeta", { room: r.id }); };

  const seen = (r, pid) => r.msgs.filter((m) => m.ts >= (r.members[pid]?.since ?? Infinity));
  const unreadOf = (r, pid) => seen(r, pid).filter((m) => m.from !== pid && m.from !== "system" && m.ts > (r.members[pid].read ?? 0)).length;
  const total = (pid) => [...rooms.values()].filter((r) => r.members[pid]).reduce((n, r) => n + unreadOf(r, pid), 0);
  const preview = (m) => (m.from === "system" ? m.text : m.text ? m.text.slice(0, 80) : "📎 Datei");

  function dmRoom(a, b, create) {
    const id = dmId(a, b);
    let r = rooms.get(id);
    if (!r && create) {
      const now = Date.now();
      r = { id, kind: "dm", title: "", creator: a, created: now, members: { [a]: { since: 0, read: 0 }, [b]: { since: 0, read: 0 } }, ai: null, msgs: [] };
      rooms.set(id, r);
      save(r);
    }
    return r;
  }

  function listFor(me) {
    const items = [];
    for (const q of people()) {
      if (q.id === me) continue;
      const r = rooms.get(dmId(me, q.id));
      if (r?.kind === "group") continue;
      const last = r ? seen(r, me).at(-1) : null;
      items.push({ id: dmId(me, q.id), kind: "dm", title: q.name, last: last ? { text: preview(last), ts: last.ts } : null, unread: r ? unreadOf(r, me) : 0, ai: !!r?.ai });
    }
    for (const r of rooms.values()) {
      if (r.kind !== "group" || !r.members[me]) continue;
      const last = seen(r, me).at(-1);
      items.push({ id: r.id, kind: "group", creator: r.creator === me, title: r.title, members: Object.keys(r.members).map(nameOf), last: last ? { text: `${last.from === me ? "Du" : last.from === "mintos" ? "mintos" : last.from === "system" ? "" : nameOf(last.from)}${last.from === "system" ? "" : ": "}${preview(last)}`, ts: last.ts } : null, unread: unreadOf(r, me) || ((r.members[me].read ?? 0) === 0 ? 1 : 0), ai: !!r.ai });
    }
    return items.sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0) || a.title.localeCompare(b.title));
  }
  const infoOf = (r, me) => ({
    id: r.id, kind: r.kind, creator: r.creator,
    title: r.kind === "dm" ? nameOf(Object.keys(r.members).find((x) => x !== me)) : r.title,
    members: Object.entries(r.members).map(([pid, m]) => ({ id: pid, name: nameOf(pid), fresh: m.since > 0 })),
    ai: r.ai ? { fresh: r.ai.since > 0 } : null,
  });

  function addMsg(r, m) {
    const msg = { id: rid(), ts: Date.now(), ...m };
    r.msgs.push(msg);
    if (r.msgs.length > KEEP) r.msgs = r.msgs.slice(-KEEP);
    return msg;
  }
  const publish = (r, msg, sender) => {
    save(r);
    emitMembers(r, "rm", { room: r.id, msg });
    const title = r.kind === "dm" ? null : r.title;
    for (const pid of Object.keys(r.members)) {
      if (pid === sender) continue;
      const who = msg.from === "mintos" ? "mintos" : nameOf(msg.from);
      const body = msg.text || "📎 Datei";
      Promise.resolve(notify(pid, title ?? who, title ? `${who}: ${body}` : body, `rm-${r.id}`)).catch(() => {});
    }
  };
  function invite(r, by, pids) {
    for (const pid of pids) {
      emitTo(pid, "rminvite", { room: r.id, by: nameOf(by), title: r.kind === "dm" ? nameOf(by) : r.title });
      Promise.resolve(notify(pid, "Neue Einladung", `${nameOf(by)} hat dich zu „${r.title || nameOf(by)}“ hinzugefügt`, `rm-${r.id}`)).catch(() => {});
    }
  }
  const system = (r, text) => { const m = addMsg(r, { from: "system", text }); save(r); emitMembers(r, "rm", { room: r.id, msg: m }); return m; };

  async function runAi(me, r, question) {
    const recent = (aiSent.get(me.id) ?? []).filter((x) => Date.now() - x < 3600000);
    if (recent.length >= 10) { publish(r, addMsg(r, { from: "mintos", via: me.id, text: "Zu viele KI-Aufrufe in der letzten Stunde, bitte später erneut." }), me.id); return; }
    recent.push(Date.now());
    aiSent.set(me.id, recent);
    const since = r.ai?.since ?? 0;
    const history = r.msgs.filter((x) => x.ts >= since && x.from !== "system").slice(-21, -1)
      .map((x) => `${x.from === "mintos" ? "mintos" : nameOf(x.from)}: ${(x.text || "[Datei]").slice(0, 500)}`).join("\n");
    const others = Object.keys(r.members).filter((x) => x !== me.id).map(nameOf);
    const state = (s, extra = {}) => emitTo(me.id, "rmai", { room: r.id, state: s, ...extra });
    const reply = (text) => publish(r, addMsg(r, { from: "mintos", via: me.id, text: String(text).slice(0, 8000) }), me.id);
    try { await ai({ me, room: r, others, question, history, reply, state }); }
    catch (e) { log("Raum-KI:", e?.message ?? e); reply("Die KI konnte nicht antworten."); }
    finally { state("done"); }
  }

  function copyIn(r, list) {
    for (const m of list) r.msgs.push({ ...m, id: rid() });
    r.msgs.sort((a, b) => a.ts - b.ts);
    if (r.msgs.length > KEEP) r.msgs = r.msgs.slice(-KEEP);
  }

  async function handle(p, req, res, url, me) {
    const roomOf = (v) => {
      const id = String(v ?? "");
      if (!RID.test(id)) return null;
      const r = rooms.get(id);
      if (r) return r.members[me.id] ? r : null;
      for (const q of people()) if (q.id !== me.id && dmId(me.id, q.id) === id) return dmRoom(me.id, q.id, true);
      return null;
    };
    const body = req.method === "POST" && !p.endsWith("/upload") ? await readJsonBody(req) : {};

    if (p === "/api/rooms/list") return send(res, 200, { items: listFor(me.id), people: people().filter((q) => q.id !== me.id) });

    if (p === "/api/rooms/history") {
      const r = roomOf(url.searchParams.get("room"));
      if (!r) return send(res, 404, { error: "Gespräch nicht gefunden" });
      const reads = Object.fromEntries(Object.entries(r.members).map(([pid, m]) => [pid, m.read ?? 0]));
      return send(res, 200, { info: infoOf(r, me.id), messages: seen(r, me.id).slice(-200), reads });
    }
    if (p === "/api/rooms/read") {
      const r = roomOf(body.room);
      if (!r) return send(res, 404, { error: "Gespräch nicht gefunden" });
      const last = seen(r, me.id).at(-1);
      if (last && (r.members[me.id].read ?? 0) < last.ts) {
        r.members[me.id].read = last.ts;
        save(r);
        emitMembers(r, "rmread", { room: r.id, who: me.id, ts: last.ts });
      }
      return send(res, 200, { ok: true });
    }
    if (p === "/api/rooms/upload" && req.method === "POST") {
      const r = roomOf(url.searchParams.get("room"));
      if (!r) return send(res, 404, { error: "Gespräch nicht gefunden" });
      if (!canUpload(me.id)) return send(res, 403, { error: "Dateien sind für dieses Profil nicht freigegeben" });
      if (Number(req.headers["content-length"] ?? 0) > maxUpload) return send(res, 413, { error: "Datei zu groß" });
      const name = `${Date.now()}-${safeName(url.searchParams.get("name"))}`;
      const dest = join(fdir(r.id), name);
      let n = 0, tooBig = false;
      const out = createWriteStream(dest, { mode: 0o600 });
      req.on("data", (c) => { n += c.length; if (n > maxUpload && !tooBig) { tooBig = true; req.destroy(); out.destroy(); } });
      req.pipe(out);
      out.on("finish", () => send(res, 200, { id: name, name: name.replace(/^\d+-/, ""), mime: mimeOf(name), size: n }));
      const bad = () => { try { unlinkSync(dest); } catch { /* ignorieren */ } };
      req.on("error", bad); out.on("error", bad); req.on("close", () => { if (tooBig) bad(); });
      return;
    }
    if (p === "/api/rooms/file") {
      const r = roomOf(url.searchParams.get("room"));
      const n = String(url.searchParams.get("n") ?? "");
      if (!r || !FID.test(n) || Number(n.split("-")[0]) < r.members[me.id].since) return send(res, 404, { error: "nicht gefunden" });
      const f = join(fdir(r.id), n);
      if (!existsSync(f) || !statSync(f).isFile()) return send(res, 404, { error: "nicht gefunden" });
      return serveFile(req, res, url, f, n);
    }

    if (p === "/api/rooms/send" && req.method === "POST") {
      const r = roomOf(body.room);
      const text = String(body.text ?? "").replace(/\r\n/g, "\n").trim();
      if (!r) return send(res, 404, { error: "Gespräch nicht gefunden" });
      const fd = fdir(r.id);
      const files = (Array.isArray(body.files) ? body.files : []).map(String).filter((f) => FID.test(f) && existsSync(join(fd, f))).slice(0, 10)
        .map((f) => ({ name: f, mime: mimeOf(f), size: statSync(join(fd, f)).size }));
      if (!text && !files.length) return send(res, 400, { error: "Leere Nachricht" });
      if (text.length > MAX_TEXT) return send(res, 400, { error: `Höchstens ${MAX_TEXT} Zeichen` });
      const recent = (sent.get(me.id) ?? []).filter((t) => Date.now() - t < 60000);
      if (recent.length >= 30) return send(res, 429, { error: "Zu viele Nachrichten, bitte kurz warten" });
      recent.push(Date.now());
      sent.set(me.id, recent);
      const m = addMsg(r, { from: me.id, text, ...(files.length ? { files } : {}) });
      r.members[me.id].read = m.ts;
      publish(r, m, me.id);
      const am = text.match(AI);
      let note;
      if (am) {
        if (!r.ai) note = "mintos ist in diesem Gespräch nicht dabei. Über „⋯ Teilnehmer“ kannst du die KI hinzufügen.";
        else runAi(me, r, am[2].trim() || "Antworte auf den bisherigen Chat.");
      }
      return send(res, 200, { ok: true, msg: m, note });
    }

    if (p === "/api/rooms/create" && req.method === "POST") {
      const title = String(body.title ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
      const ids = [...new Set((Array.isArray(body.members) ? body.members : []).map(String))].filter((x) => PID.test(x) && x !== me.id && hasPerson(x));
      if (!title) return send(res, 400, { error: "Bitte einen Namen für die Gruppe eintragen" });
      if (!ids.length) return send(res, 400, { error: "Bitte mindestens eine Person wählen" });
      if (ids.length + 1 > MAX_MEMBERS) return send(res, 400, { error: `Höchstens ${MAX_MEMBERS} Teilnehmer` });
      if ([...rooms.values()].filter((x) => x.kind === "group" && x.creator === me.id).length >= MAX_GROUPS) return send(res, 400, { error: "Zu viele Gruppen" });
      const now = Date.now();
      const r = { id: `g-${randomBytes(5).toString("hex")}`, kind: "group", title, creator: me.id, created: now, members: { [me.id]: { since: 0, read: now } }, ai: body.ai ? { since: body.history ? 0 : now } : null, msgs: [] };
      for (const x of ids) r.members[x] = { since: body.history ? 0 : now, read: 0 };
      if (body.conv && body.history) {
        const list = (convMsgs(me.id, String(body.conv)) ?? []).map((c) => (c.role === "user" ? { from: me.id, text: c.text, ts: c.ts } : { from: "mintos", via: me.id, text: c.text, ts: c.ts }));
        copyIn(r, list);
      }
      rooms.set(r.id, r);
      invite(r, me.id, ids);
      system(r, `${me.name} hat die Gruppe erstellt${body.history && body.conv ? " und den bisherigen Verlauf geteilt" : ""}.`);
      meta(r);
      return send(res, 200, { ok: true, room: r.id });
    }

    if (p === "/api/rooms/share" && req.method === "POST") {
      const cid = String(body.conv ?? "");
      const pid = String(body.person ?? "");
      if (!PID.test(pid) || pid === me.id || !hasPerson(pid)) return send(res, 400, { error: "Person nicht verfügbar" });
      const hist = convMsgs(me.id, cid);
      if (!hist) return send(res, 404, { error: "Gespräch nicht gefunden" });
      const ex = [...rooms.values()].find((x) => x.src?.owner === me.id && x.src.cid === cid && x.members[me.id]);
      if (ex) return send(res, 200, { ok: true, room: ex.id, existing: true });
      const now = Date.now();
      const share = !!body.history;
      const r = { id: `g-${randomBytes(5).toString("hex")}`, kind: "group", title: String(body.title ?? "KI-Gespräch").slice(0, 60), creator: me.id, created: now, src: { owner: me.id, cid },
        members: { [me.id]: { since: 0, read: now }, [pid]: { since: share ? 0 : now, read: 0 } }, ai: { since: share ? 0 : now }, msgs: [] };
      if (share) copyIn(r, hist.map((c) => (c.role === "user" ? { from: me.id, text: c.text, ts: c.ts } : { from: "mintos", via: me.id, text: c.text, ts: c.ts })));
      rooms.set(r.id, r);
      invite(r, me.id, [pid]);
      system(r, `${me.name} hat ${nameOf(pid)} zu diesem Gespräch eingeladen${share ? " und den bisherigen Verlauf geteilt" : ""}.`);
      meta(r);
      convsChanged(me.id);
      return send(res, 200, { ok: true, room: r.id });
    }

    const r = roomOf(body.room);
    if (!r) return send(res, 404, { error: "Gespräch nicht gefunden" });

    if (p === "/api/rooms/add" && req.method === "POST") {
      const pid = String(body.person ?? "");
      if (!PID.test(pid) || !hasPerson(pid) || r.members[pid]) return send(res, 400, { error: "Person nicht verfügbar" });
      const now = Date.now();
      const share = !!body.history;
      if (r.kind === "dm") {
        const peer = Object.keys(r.members).find((x) => x !== me.id);
        r.kind = "group";
        r.title = `${nameOf(me.id)}, ${nameOf(peer)}, ${nameOf(pid)}`.slice(0, 60);
        r.creator = me.id;
      }
      if (Object.keys(r.members).length >= MAX_MEMBERS) return send(res, 400, { error: `Höchstens ${MAX_MEMBERS} Teilnehmer` });
      r.members[pid] = { since: share ? 0 : now, read: 0 };
      invite(r, me.id, [pid]);
      system(r, `${me.name} hat ${nameOf(pid)} hinzugefügt${share ? " (sieht den bisherigen Verlauf)" : ""}.`);
      meta(r);
      return send(res, 200, { ok: true, room: r.id });
    }
    if (p === "/api/rooms/ai" && req.method === "POST") {
      if (body.on) { if (r.ai) return send(res, 400, { error: "mintos ist schon dabei" }); r.ai = { since: body.history ? 0 : Date.now() }; system(r, `${me.name} hat mintos hinzugefügt${body.history ? " (kennt den bisherigen Verlauf)" : ""}.`); }
      else { if (!r.ai) return send(res, 400, { error: "mintos ist nicht dabei" }); r.ai = null; system(r, `${me.name} hat mintos entfernt.`); }
      meta(r);
      return send(res, 200, { ok: true });
    }
    if (r.kind !== "group") return send(res, 400, { error: "Nur in Gruppen möglich" });
    if (p === "/api/rooms/rename" && req.method === "POST") {
      const t = String(body.title ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (!t) return send(res, 400, { error: "ungültig" });
      r.title = t; save(r); meta(r);
      return send(res, 200, { ok: true });
    }
    if (p === "/api/rooms/delete" && req.method === "POST") {
      if (r.creator !== me.id) return send(res, 403, { error: "Nur der Ersteller löscht die Gruppe für alle" });
      const ids = Object.keys(r.members);
      rooms.delete(r.id);
      try { unlinkSync(file(r.id)); } catch { /* ignorieren */ }
      try { rmSync(join(dir, "files", r.id), { recursive: true, force: true }); } catch { /* ignorieren */ }
      for (const pid of ids) emitTo(pid, "rmmeta", { room: r.id });
      convsChanged(me.id);
      return send(res, 200, { ok: true });
    }
    if (p === "/api/rooms/remove" && req.method === "POST") {
      const pid = String(body.person ?? "");
      if (r.creator !== me.id) return send(res, 403, { error: "Nur der Ersteller entfernt Teilnehmer" });
      if (pid === me.id || !r.members[pid]) return send(res, 400, { error: "ungültig" });
      system(r, `${me.name} hat ${nameOf(pid)} entfernt.`);
      delete r.members[pid];
      save(r); meta(r, [pid]);
      return send(res, 200, { ok: true });
    }
    if (p === "/api/rooms/leave" && req.method === "POST") {
      system(r, `${me.name} hat die Gruppe verlassen.`);
      delete r.members[me.id];
      const rest = Object.keys(r.members);
      if (!rest.length) { rooms.delete(r.id); try { unlinkSync(file(r.id)); } catch { /* ignorieren */ } }
      else { if (r.creator === me.id) r.creator = rest[0]; save(r); }
      meta(r, [me.id]);
      convsChanged(me.id);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: "unbekannt" });
  }
  return { handle, total, hiddenConv };
}
