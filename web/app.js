"use strict";
const $ = (s, r = document) => r.querySelector(s);
const md = window.markdownit({ html: false, linkify: true, breaks: true });
const S = { cur: null, convs: [], unread: new Set(), msgs: [], els: new Map(), busy: false, status: null, live: "", me: null, cid: null, uploads: [], uploading: 0, es: null, stick: true };
const list = $("#list"), scroller = $("#scroll"), input = $("#input"), sendBtn = $("#send");

const api = async (path, opts = {}) => {
  const r = await fetch(path, { credentials: "same-origin", ...opts, headers: { "X-MW": "1", ...(opts.headers || {}) } });
  if (r.status === 401) { showLogin(); throw new Error("nicht angemeldet"); }
  return r;
};
const post = (p, body) => api(p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const strip = (s) => String(s ?? "").replace(/\[\[[^\[\]]*$/, "");
const fileUrl = (f, dl) => (f.room ? `/api/rooms/file?room=${encodeURIComponent(f.room)}&n=${encodeURIComponent(f.name)}` : `/api/file?d=${f.dir}&n=${encodeURIComponent(f.name)}`) + (dl ? "&dl=1" : "");
const shown = (n) => n.replace(/^\d{10,}-/, "");
const fmtSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
let toastT;
function toast(t) { const e = $("#toast"); e.textContent = t; e.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (e.hidden = true), 2800); }

function renderMd(text) {
  const box = el("div", "md", md.render(text));
  box.querySelectorAll("a").forEach((a) => { a.target = "_blank"; a.rel = "noopener noreferrer"; });
  box.querySelectorAll("table").forEach((t) => { const w = el("div", "tbl"); t.replaceWith(w); w.append(t); });
  box.querySelectorAll("pre").forEach((pre) => {
    const b = el("button", "copy", "Kopieren");
    b.type = "button";
    b.onclick = () => copy(pre.querySelector("code")?.textContent ?? "").then(() => { b.textContent = "Kopiert"; setTimeout(() => (b.textContent = "Kopieren"), 1500); });
    pre.append(b);
  });
  return box;
}
async function copy(t) {
  try { await navigator.clipboard.writeText(t); } catch { const a = el("textarea"); a.value = t; document.body.append(a); a.select(); document.execCommand("copy"); a.remove(); }
}

// Teilen-Dialog statt Navigation: so bleibt die App offen. Ohne Teilen-Unterstützung normaler Download.
async function shareFile(f, btn) {
  if (btn.dataset.busy) return;
  btn.dataset.busy = "1"; btn.style.opacity = ".5";
  try {
    const r = await fetch(fileUrl(f, true), { credentials: "same-origin" });
    if (!r.ok) throw new Error(r.status);
    const blob = await r.blob();
    const file = new File([blob], shown(f.name), { type: f.mime || blob.type || "application/octet-stream" });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e?.name === "AbortError") return; }
    }
    const u = URL.createObjectURL(blob);
    const d = el("a"); d.href = u; d.download = file.name; document.body.append(d); d.click(); d.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  } catch { toast("Datei konnte nicht geöffnet werden"); }
  finally { delete btn.dataset.busy; btn.style.opacity = ""; }
}

function fileBtns(f, previewUrl) {
  const row = el("div", "file-btns");
  if (previewUrl) { const pv = el("a", "fbtn", "Vorschau"); pv.href = previewUrl; pv.target = "_blank"; row.append(pv); }
  const op = el("a", "fbtn", "Öffnen in…"); op.href = fileUrl(f, true); op.onclick = (e) => { e.preventDefault(); shareFile(f, op); }; row.append(op);
  return row;
}

function fileEl(f) {
  const url = fileUrl(f);
  if (/^image\//.test(f.mime)) {
    const box = el("div", "img-card");
    const a = el("a"); a.href = url; a.target = "_blank"; const i = el("img", "att"); i.src = url; i.loading = "lazy"; i.alt = shown(f.name); a.append(i);
    box.append(a, fileBtns(f, url));
    return box;
  }
  if (/^audio\//.test(f.mime)) { const a = el("audio"); a.controls = true; a.preload = "metadata"; a.src = url; return a; }
  const ico = /pdf/.test(f.mime) ? "📕" : /word/.test(f.mime) ? "📘" : /sheet|csv/.test(f.mime) ? "📗" : "📄";
  const info = `<span class="ico">${ico}</span><span><div class="nm">${esc(shown(f.name))}</div>${f.size ? `<div class="sz">${fmtSize(f.size)}</div>` : ""}</span>`;
  const box = el("div", "file-card");
  const head = el("div", "file"); head.innerHTML = info; box.append(head);
  const office = /\.(docx?|xlsx?|pptx?|odt|ods|odp|rtf)$/i.test(f.name);
  box.append(fileBtns(f, office ? `/api/preview?d=${f.dir}&n=${encodeURIComponent(f.name)}` : /pdf/.test(f.mime) ? url : null));
  return box;
}

function msgEl(m) {
  const wrap = el("div", `msg ${m.role === "user" ? "user" : "bot"}`);
  wrap.dataset.id = m.id;
  if (m.role === "user") {
    const b = el("div", "bubble");
    if (m.text) b.append(document.createTextNode(m.text));
    for (const f of m.files ?? []) b.append(fileEl(f));
    wrap.append(b);
    const act = el("div", "actions user-actions");
    const mk = (label, svg, fn) => { const x = el("button", "", svg); x.type = "button"; x.title = label; x.setAttribute("aria-label", label); x.onclick = (e) => { e.stopPropagation(); fn(x); }; return x; };
    const ICO_COPY = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 017.5 4H15"/></svg>';
    const ICO_OK = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    const ICO_AGAIN = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 11-2.6-5.9"/><path d="M20 4v4.5h-4.5"/></svg>';
    if (m.text) act.append(mk("Kopieren", ICO_COPY, (x) => copy(m.text).then(() => { x.innerHTML = ICO_OK; setTimeout(() => (x.innerHTML = ICO_COPY), 1500); })));
    if (m.text || m.files?.length) act.append(mk("Nochmal senden", ICO_AGAIN, () => { if (S.busy) return toast("Warte kurz, ich arbeite noch"); send(m.text || "", (m.files ?? []).map((f) => f.name)); }));
    wrap.append(act);
    wrap.addEventListener("click", () => wrap.classList.toggle("tapped"));
    return wrap;
  }
  if (m.kind === "approval") {
    const c = el("div", "card");
    c.append(el("div", "lead", "🔐 Freigabe nötig"), Object.assign(el("div", "txt"), { textContent: m.text }));
    if (m.state === "open") {
      const row = el("div", "chips");
      const yes = el("button", "chip primary", "Erlauben"), no = el("button", "chip", "Ablehnen");
      yes.onclick = () => decide(m.id, true, row); no.onclick = () => decide(m.id, false, row);
      row.append(yes, no);
      c.append(row);
    } else {
      const t = { allowed: "✅ Erlaubt", denied: "❌ Abgelehnt", expired: "⌛ Nicht erteilt (Zeit abgelaufen)" }[m.state] ?? "";
      c.append(el("div", `state ${m.state}`, t));
    }
    wrap.append(c);
    return wrap;
  }
  if (m.kind === "file") { wrap.append(fileEl(m.file)); return wrap; }
  wrap.append(renderMd(strip(m.text)));
  if (m.kind === "choices") wrap.append(chipsEl(m));
  const act = el("div", "actions");
  const cp = el("button", "", "Kopieren");
  cp.type = "button";
  cp.onclick = () => copy(m.text).then(() => { cp.textContent = "Kopiert"; setTimeout(() => (cp.textContent = "Kopieren"), 1500); });
  act.append(cp);
  wrap.append(act);
  wrap.addEventListener("click", () => wrap.classList.toggle("tapped"));
  return wrap;
}

function chipsEl(m) {
  const row = el("div", `chips${m.state === "open" ? "" : " closed"}`);
  const sel = new Set();
  m.options.forEach((o, i) => {
    const b = el("button", "chip");
    b.type = "button";
    b.textContent = o;
    if (m.state === "done" && (m.picked ?? []).includes(i)) b.classList.add("picked");
    b.onclick = (ev) => {
      ev.stopPropagation();
      if (!m.multi) return answer(m.id, [i]);
      sel.has(i) ? sel.delete(i) : sel.add(i);
      b.classList.toggle("sel", sel.has(i));
    };
    row.append(b);
  });
  if (m.multi && m.state === "open") {
    const ok = el("button", "chip primary", "Fertig");
    ok.type = "button";
    ok.onclick = (ev) => { ev.stopPropagation(); answer(m.id, [...sel]); };
    row.append(ok);
  }
  return row;
}
const answer = (id, picks) => post("/api/choice", { id, picks }).then((r) => { if (!r.ok) toast("Auswahl nicht mehr gültig"); }).catch(() => {});
const decide = (id, ok) => post("/api/approve", { id, ok }).then((r) => { if (!r.ok) toast("Freigabe nicht mehr gültig"); }).catch(() => {});

function addEl(m) {
  const e = msgEl(m);
  S.els.set(m.id, e);
  const live = $("#live");
  live ? list.insertBefore(e, live) : list.append(e);
}
function refreshEmpty() {
  renderQuick();
  $("#empty").hidden = S.room || S.msgs.length > 0 || S.busy;
}
function nearBottom() { return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140; }
function toBottom(force) { if (force || (S.stick && !S.hold)) requestAnimationFrame(() => (scroller.scrollTop = scroller.scrollHeight)); }
scroller.addEventListener("scroll", () => { S.stick = nearBottom(); $("#jump").hidden = S.stick; }, { passive: true });
$("#jump").onclick = () => toBottom(true);

function renderAll() {
  list.innerHTML = "";
  S.els.clear();
  S.msgs.forEach(addEl);
  renderLive();
  refreshEmpty();
  toBottom(true);
}

// Während einer Antwort Platz unter dem Text lassen, damit man von Anfang an lesen kann, ohne dass die Ansicht mitläuft.
function setPad(on) { list.style.paddingBottom = on ? `${Math.max(0, scroller.clientHeight - 140)}px` : ""; }

function renderLive() {
  let live = $("#live");
  if (!S.busy) { live?.remove(); setPad(false); updateSend(); return; }
  setPad(true);
  if (!live) { live = el("div", "msg bot"); live.id = "live"; list.append(live); }
  const text = strip(S.live);
  live.innerHTML = "";
  if (text) live.append(renderMd(text));
  if (S.img) live.append(el("div", "img-ghost"));
  const st = el("div", "status");
  st.innerHTML = `<span class="dots"><i></i><i></i><i></i></span>${S.status && pref("status", "1") === "1" ? `<span>${esc(S.status)}…</span>` : ""}`;
  live.append(st);
  updateSend();
  S.stick = nearBottom(); $("#jump").hidden = S.stick;
}

function updateSend() {
  const has = input.value.trim() || S.uploads.length;
  sendBtn.classList.toggle("stop", S.busy && !has);
  sendBtn.disabled = S.uploading > 0 || (!has && !S.busy);
  refreshEmpty();
}

function onEvent(type, d) {
  if (type.startsWith("rm")) return rmEvent(type, d);
  if (type === "convs") { S.convs = d.convs; renderDrawer(); updateTitle(); return; }
  if (type === "used") { const c = S.convs?.find((x) => x.id === d.cid); if (c) c.used = d.used; if (d.cid === S.cur) updateTitle(); return; }
  if (type === "model") { S.me.model = d.model; S.me.modelName = d.modelName; updateTitle(); return; }
  if (type === "convdel") {
    S.unread.delete(d.cid);
    if (d.cid === S.cur) { S.cur = null; S.convs = S.convs.filter((c) => c.id !== d.cid); openConv(pickDefault()); }
    return;
  }
  if (d.cid && d.cid !== S.cur) { if (type === "msg" && d.role === "assistant") { S.unread.add(d.cid); renderDrawer(); } return; }
  if (type === "msg") {
    S.msgs.push(d);
    addEl(d);
    if (d.role === "assistant" && S.live) { S.live = ""; renderLive(); }
    refreshEmpty();
    if (d.role === "user") {
      S.hold = true;
      setPad(true); S.stick = false;
      requestAnimationFrame(() => S.els.get(d.id)?.scrollIntoView({ block: "start" }));
    } else toBottom();
  } else if (type === "upd") {
    const m = S.msgs.find((x) => x.id === d.id);
    if (!m) return;
    Object.assign(m, d.patch);
    const old = S.els.get(m.id), ne = msgEl(m);
    old?.replaceWith(ne);
    S.els.set(m.id, ne);
  } else if (type === "del") {
    S.msgs = S.msgs.filter((x) => x.id !== d.id);
    S.els.get(d.id)?.remove();
    S.els.delete(d.id);
    refreshEmpty();
  } else if (type === "status") {
    S.busy = d.busy; S.status = d.text; S.img = !!d.img && d.busy;
    if (!d.busy) { S.live = ""; setTimeout(() => (S.hold = false), 800); }
    renderLive();
  } else if (type === "live") {
    S.live = d.text;
    renderLive();
  } else if (type === "reset") {
    S.msgs = []; S.live = "";
    renderAll();
  }
}

async function loadHistory() {
  const r = await api(`/api/history?c=${S.cur}`);
  if (!r.ok) { S.cur = null; return openConv(pickDefault()); }
  const h = await r.json();
  S.msgs = h.messages; S.busy = h.busy; S.status = h.status; S.img = !!h.img; S.live = h.live || "";
  renderAll();
  updateTitle();
}
async function loadConvs() {
  const r = await api("/api/convs");
  S.convs = (await r.json()).convs;
  await loadCats().catch(() => {});
  renderDrawer();
}
const pickDefault = () => {
  const saved = localStorage.getItem("mw-cur");
  const real = S.convs.filter((c) => !c.sys);
  return S.convs.find((c) => c.id === saved)?.id ?? real[0]?.id ?? null;
};
async function loadCats() {
  if (!S.cats) S.cats = (await (await api("/api/categories")).json()).categories;
  return S.cats;
}
const catOf = (id) => S.cats?.find((q) => q.id === id);
async function newConvSheet() {
  const cats = await loadCats().catch(() => null);
  if (!cats) return openConv(null);
  openSheet((sh) => {
    sh.append(el("h3", "", "Worum geht es?"), el("p", "sheet-note", "Die Kategorie stellt Stil und Arbeitsweise der KI für dieses Gespräch ein und lässt sich danach nicht mehr ändern. Mit ✎ passt du den Kontext-Prompt an."));
    for (const c of cats) {
      const row = el("div", "cat-row");
      const b = el("button", "cat-opt", `<span class="cat-ico">${esc(c.icon)}</span><span><b>${esc(c.label)}${c.edited ? " ·  angepasst" : ""}</b><small>${esc(c.desc)}</small></span>`);
      b.type = "button";
      b.onclick = () => { closeSheet(); openConv(null, c.id); };
      const ed = el("button", "cat-edit", "✎"); ed.type = "button"; ed.setAttribute("aria-label", "Kategorie bearbeiten");
      ed.onclick = () => catEditSheet(c);
      row.append(b, ed);
      sh.append(row);
    }
    const add = el("button", "cat-opt", `<span class="cat-ico">＋</span><span><b>Eigene Kategorie</b><small>Name und Kontext-Prompt selbst festlegen</small></span>`);
    add.type = "button"; add.onclick = () => catEditSheet(null);
    sh.append(add);
  });
}
function catEditSheet(c) {
  const isNew = !c, builtin = c && !c.custom;
  openSheet((sh) => {
    sh.append(el("h3", "", isNew ? "Neue Kategorie" : builtin ? `${c.icon} ${c.label} bearbeiten` : "Kategorie bearbeiten"));
    sh.append(el("p", "wz-lead", "Der Kontext-Prompt wird dem Gespräch als Schwerpunkt mitgegeben. Er ändert nie Rechte, Freigaben oder Sicherheitsregeln. Keine Passwörter eintragen."));
    let icon, label, desc;
    if (!builtin) {
      const f = (ph, v, max) => { const i = el("input", "instr-in"); i.placeholder = ph; i.value = v ?? ""; i.maxLength = max; return i; };
      icon = f("Symbol, z. B. 📐", c?.icon, 4); label = f("Name", c?.label, 40); desc = f("Kurzbeschreibung (optional)", c?.desc, 80);
      sh.append(icon, label, desc);
    }
    const ta = el("textarea", "instr-ta"); ta.value = c?.hint ?? ""; ta.rows = 10; ta.maxLength = 1500; ta.spellcheck = false;
    ta.placeholder = "Kontext-Prompt, z. B. „Schwerpunkt dieses Gesprächs: Mathematik. Erkläre Schritt für Schritt …“";
    const cnt = el("small", "instr-cnt"); const upd = () => { cnt.textContent = `${ta.value.length} / 1500`; }; ta.oninput = upd; upd();
    sh.append(ta, cnt);
    const row = el("div", "chips");
    const run = async (body, msg) => {
      const r = await post("/api/categories", body).catch(() => null);
      if (!r?.ok) return toast((await r?.json().catch(() => ({})))?.error || "Speichern fehlgeschlagen");
      S.cats = null; await loadCats().catch(() => {}); renderDrawer(); toast(msg); newConvSheet();
    };
    const save = el("button", "chip primary", "Speichern"); save.type = "button";
    save.onclick = () => run({ op: "save", id: c?.id, icon: icon?.value, label: label?.value, desc: desc?.value, hint: ta.value }, "Gespeichert");
    row.append(save);
    if (builtin && c.edited) { const rs = el("button", "chip", "Voreinstellung"); rs.type = "button"; rs.onclick = () => run({ op: "reset", id: c.id }, "Voreinstellung wiederhergestellt"); row.append(rs); }
    if (c?.custom) { const del = el("button", "chip", "Löschen"); del.type = "button"; del.onclick = () => { if (confirm("Kategorie löschen? Bestehende Gespräche wechseln zu „Allgemein“.")) run({ op: "delete", id: c.id }, "Gelöscht"); }; row.append(del); }
    const back = el("button", "chip", "Zurück"); back.type = "button"; back.onclick = () => newConvSheet(); row.append(back);
    sh.append(row);
  });
}
async function openConv(id, cat) {
  rmLeave();
  if (!id) { const r = await post("/api/conv", { cat }); if (!r.ok) return toast((await r.json()).error || "Fehler"); id = (await r.json()).id; await loadConvs(); }
  S.cur = id;
  localStorage.setItem("mw-cur", id);
  S.unread.delete(id);
  S.live = ""; S.busy = false; S.status = null; S.img = false;
  closeDrawer();
  renderDrawer();
  await loadHistory();
}
const curConv = () => S.convs.find((c) => c.id === S.cur);
function updateTitle() {
  renderQuick();
  $("#btn-quick").hidden = !!S.room;
  if (S.room) { const n = R.info?.title ?? ""; $("#title-text").textContent = n; document.title = `${n} – mintos`; return; }
  const c = curConv();
  $("#title-text").textContent = c ? c.title : "mintos";
  const used = S.convs?.find((c) => c.id === S.cur)?.used;
  $("#model-line").textContent = (S.me?.modelName ?? "") + (S.me?.model === "auto" && used ? ` · ${used}` : "");
  document.title = c && c.title !== "Neues Gespräch" ? `${c.title} – mintos` : "mintos";
}

function connect() {
  S.es?.close();
  const es = new EventSource("/api/events");
  S.es = es;
  es.addEventListener("hello", async (e) => {
    if (S.offline) { S.offline = false; toast("Wieder verbunden"); }
    S.client = JSON.parse(e.data).id;
    try {
      await loadConvs();
      const info = await (await api("/api/me")).json();
      Object.assign(S.me, info);
      if (S.cur && !curConv()) S.cur = null;
      if (S.room) await rmOpen(S.room); else if (S.cur) await loadHistory(); else await openConv(pickDefault());
    } catch { /* wird beim nächsten Verbinden erneut versucht */ }
    sendVis();
  });
  for (const t of ["msg", "upd", "del", "status", "live", "reset", "convs", "model", "used", "convdel", "rm", "rmread", "rmmeta", "rmai", "rminvite"]) es.addEventListener(t, (e) => onEvent(t, JSON.parse(e.data)));
  es.onerror = () => { if (!S.offline) { S.offline = true; toast("Verbindung unterbrochen, verbinde neu…"); } if (es.readyState === EventSource.CLOSED) api("/api/me").then(() => setTimeout(connect, 1500)).catch(() => {}); };
}
const sendVis = () => S.client && post("/api/vis", { client: S.client, visible: document.visibilityState === "visible" }).catch(() => {});
setInterval(() => { if (document.visibilityState === "visible") sendVis(); }, 20000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") { if (S.me) connect(); } else sendVis();
});

// ---- Senden ----
async function send(text, again) {
  const files = again ?? S.uploads.map((u) => u.id);
  if (!again) { S.uploads = []; renderPending(); }
  S.stick = true;
  if (S.room) return rmSend(text, files);
  await post("/api/send", { c: S.cur, text, files, fact: S.fact }).catch(() => toast("Senden fehlgeschlagen"));
}
$("#composer").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text && !S.uploads.length) { if (S.busy) send("/stop"); return; }
  const inv = S.me?.full ? rmInviteTargets(text) : [];
  input.value = ""; autosize();
  if (inv.length) return rmInviteThen(inv, text, () => { input.value = text; autosize(); }, () => send(text));
  send(text);
});
function autosize() { input.style.height = "auto"; input.style.height = `${Math.min(input.scrollHeight, window.innerHeight * 0.4)}px`; updateSend(); }
input.addEventListener("input", autosize);
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer:fine)").matches && pref("enter", "1") === "1") { e.preventDefault(); $("#composer").requestSubmit(); }
});

function renderPending() {
  const box = $("#pending");
  box.innerHTML = "";
  S.uploads.forEach((u, i) => {
    const c = el("span", `pchip${u.up ? " up" : ""}`);
    c.append(document.createTextNode(`📎 ${u.name}`));
    if (!u.up) { const x = el("button", "", "×"); x.type = "button"; x.onclick = () => { S.uploads.splice(i, 1); renderPending(); }; c.append(x); }
    box.append(c);
  });
  updateSend();
}
async function uploadFiles(files) {
  for (const f of files) {
    const u = { name: f.name, up: true };
    S.uploads.push(u); S.uploading++; renderPending();
    try {
      const r = await api(S.room ? `/api/rooms/upload?room=${encodeURIComponent(S.room)}&name=${encodeURIComponent(f.name)}` : `/api/upload?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
      if (!r.ok) throw new Error((await r.json()).error || "Fehler");
      Object.assign(u, await r.json(), { up: false });
    } catch (err) {
      S.uploads.splice(S.uploads.indexOf(u), 1);
      toast(`Upload fehlgeschlagen: ${err.message}`);
    }
    S.uploading--; renderPending();
  }
}
$("#file").addEventListener("change", async (e) => {
  const fs = [...e.target.files];
  e.target.value = "";
  await uploadFiles(fs);
});

// Dateien per Drag & Drop oder Einfügen (Strg+V)
{
  const drop = el("div", "drop-overlay");
  drop.innerHTML = "<div><b>Dateien hier ablegen</b><span>Sie werden an die Nachricht angehängt</span></div>";
  drop.hidden = true;
  document.body.append(drop);
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
  const ok = () => S.me?.full && !$("#app").hidden && $("#sheet").hidden;
  addEventListener("dragenter", (e) => { if (!hasFiles(e) || !ok()) return; e.preventDefault(); depth++; drop.hidden = false; });
  addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener("dragleave", (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) drop.hidden = true; });
  addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; drop.hidden = true;
    if (!ok()) return;
    const fs = [...e.dataTransfer.files];
    if (fs.length) uploadFiles(fs);
  });
  addEventListener("paste", (e) => {
    const fs = [...(e.clipboardData?.files ?? [])];
    if (!fs.length || !ok()) return;
    e.preventDefault();
    uploadFiles(fs.map((f) => (f.name && f.name !== "image.png" ? f : new File([f], `Einfuegung-${Date.now()}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, { type: f.type }))));
  });
}

// ---- Gespräche (Seitenleiste) ----
const wide = matchMedia("(min-width: 900px)");
function openDrawer() { $("#drawer").classList.add("open"); $("#drawer-bg").hidden = wide.matches; }
function closeDrawer() { convMenu = null; $("#drawer").classList.remove("open"); $("#drawer-bg").hidden = true; }
$("#btn-drawer").onclick = openDrawer;
$("#drawer-bg").onclick = closeDrawer;
$("#drawer-settings").onclick = () => { if (!wide.matches) closeDrawer(); settingsSheet(); };
$("#drawer-new").onclick = () => newConvSheet();
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "jetzt"; if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60); if (h < 24) return `vor ${h} Std.`;
  const d = Math.round(h / 24); return d === 1 ? "gestern" : `vor ${d} Tagen`;
};
let convMenu = null; // { id, mode: "menu" | "rename" | "delete" }
function renderDrawer() {
  drawerInfo();
  const box = $("#drawer-list");
  if (!box) return;
  box.innerHTML = "";
  const rows = S.convs.map((c) => ({ t: c.updated, c }));
  if (typeof R !== "undefined") for (const q of R.items) if (q.last) rows.push({ t: q.last.ts, q });
  rows.sort((x, y) => (y.c?.sys ? 1 : 0) - (x.c?.sys ? 1 : 0) || y.t - x.t);
  for (const { c, q } of rows) {
    if (q) { box.append(roomRow(q)); continue; }
    const wrap = el("div", "conv-wrap");
    const row = el("div", `conv${c.id === S.cur ? " cur" : ""}`);
    const main = el("button", "conv-main");
    main.type = "button";
    main.innerHTML = `<span class="conv-title">${c.sys ? "🔔 " : c.cat && c.cat !== "allgemein" ? (catOf(c.cat)?.icon ?? "") + " " : ""}${esc(c.title)}</span><span class="conv-sub">${c.busy ? "arbeitet…" : ago(c.updated)}</span>`;
    main.onclick = () => openConv(c.id);
    row.append(main);
    if (c.busy) row.append(el("span", "dots", "<i></i><i></i><i></i>"));
    else if (S.unread.has(c.id)) row.append(el("span", "unread"));
    const more = el("button", "conv-more", "⋯");
    more.type = "button";
    more.setAttribute("aria-label", "Gespräch verwalten");
    more.onclick = () => { convMenu = convMenu?.id === c.id ? null : { id: c.id, mode: "menu" }; renderDrawer(); };
    row.append(more);
    wrap.append(row);
    if (convMenu?.id === c.id) wrap.append(convActions(c));
    box.append(wrap);
  }
  if (typeof rmRenderList === "function") rmRenderList();
}
function convActions(c) {
  const box = el("div", "conv-actions");
  const btn = (label, cls, fn) => { const b = el("button", `chip ${cls || ""}`, esc(label)); b.type = "button"; b.onclick = fn; return b; };
  const done = () => { convMenu = null; renderDrawer(); };
  if (convMenu.mode === "rename") {
    const inp = el("input", "conv-input");
    inp.value = c.title; inp.maxLength = 60;
    const save = async () => {
      const t = inp.value.trim();
      if (t && t !== c.title) await post("/api/conv/rename", { id: c.id, title: t }).catch(() => toast("Umbenennen fehlgeschlagen"));
      done();
    };
    inp.onkeydown = (e) => { if (e.key === "Enter") save(); else if (e.key === "Escape") done(); };
    box.append(inp, btn("OK", "primary", save));
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
  } else if (convMenu.mode === "delete") {
    box.append(el("span", "conv-ask", "Sicher?"),
      btn(c.sys ? "Leeren" : "Löschen", "danger", async () => { done(); await post("/api/conv/delete", { id: c.id }).catch(() => toast("Löschen fehlgeschlagen")); }),
      btn("Abbrechen", "", done));
  } else {
    if (!c.sys) box.append(btn("✏️ Umbenennen", "", () => { convMenu.mode = "rename"; renderDrawer(); }));
    box.append(btn(c.sys ? "🧹 Leeren" : "🗑️ Löschen", "", () => { convMenu.mode = "delete"; renderDrawer(); }));
  }
  return box;
}
wide.addEventListener("change", () => { $("#drawer-bg").hidden = true; });
window.addEventListener("hashchange", () => { const m = location.hash.match(/c=([a-f0-9]+)/); const d = location.hash.match(/c=((?:dm|g)-[a-f0-9]+)/); if (d) { history.replaceState(null, "", location.pathname); rmOpen(d[1]); } else if (m) { history.replaceState(null, "", location.pathname); openConv(m[1]); } });
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.cid) (e.data.cid.startsWith("rm-") ? rmOpen(e.data.cid.slice(3)) : openConv(e.data.cid)); });

// ---- Einstellungen (pro Gerät) ----
const pref = (k, d) => localStorage.getItem("pref-" + k) ?? d;
const setPref = (k, v) => localStorage.setItem("pref-" + k, v);
const FONTS = { s: "Klein", m: "Normal", l: "Groß" };
const ACCENTS = { green: ["Grün", "#1F8F6B"], blue: ["Blau", "#2F6FDE"], violet: ["Violett", "#7A52C9"], orange: ["Orange", "#D9722B"] };
function applyPrefs() {
  const r = document.documentElement;
  r.dataset.fs = pref("fs", "m");
  if (pref("accent", "green") === "green") r.removeAttribute("data-accent"); else r.dataset.accent = pref("accent", "green");
  $("#quick").hidden = pref("quick", "1") !== "1";
}

// ---- Darstellung ----
const THEMES = { system: "System", light: "Hell", dark: "Dunkel" };
const themeMetas = [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => [m, m.content]);
function applyTheme() {
  const th = localStorage.getItem("theme") || "system";
  if (th === "system") document.documentElement.removeAttribute("data-theme"); else document.documentElement.dataset.theme = th;
  for (const [m, c] of themeMetas) m.content = th === "light" ? "#FAF9F5" : th === "dark" ? "#262624" : c;
}
applyTheme();

// ---- Menü ----
function openSheet(build) {
  const sh = $("#sheet");
  sh.innerHTML = "";
  const x = el("div", "sheet-x", '<button type="button" aria-label="Schließen"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>');
  x.firstChild.onclick = closeSheet;
  sh.append(x);
  build(sh);
  sh.hidden = false; $("#sheet-bg").hidden = false;
}
function closeSheet() { $("#sheet").hidden = true; $("#sheet-bg").hidden = true; }
$("#sheet-bg").onclick = closeSheet;
const item = (icon, label, sub, fn, tick) => {
  const b = el("button", "item", `<span>${icon}</span><span><div>${esc(label)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</span>${tick ? '<span class="tick">✓</span>' : ""}`);
  b.type = "button";
  b.onclick = fn;
  return b;
};
$("#model-line").onclick = () => modelSheet();
$("#btn-quick").onclick = () => send("menü");
let infoAt = 0;
async function drawerInfo() {
  if (Date.now() - infoAt < 60000 && $("#ds-sub")?.textContent) return;
  infoAt = Date.now();
  const n = $("#ds-name"), s = $("#ds-sub");
  if (n && S.me?.name) n.textContent = S.me.name;
  try {
    const r = await api("/api/quota");
    const q = (await r.json()).snapshots?.premium_interactions;
    if (!r.ok || !q?.resetDate) return;
    const days = Math.max(0, Math.ceil((new Date(q.resetDate) - Date.now()) / 864e5));
    const d = new Date(q.resetDate).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" });
    const ent = q.entitlementRequests || 1, extra = q.overageAllowedWithExhaustedQuota ? q.overageEntitlement || 0 : 0, total = ent + extra;
    let bar = $("#ds-bar");
    if (!bar) { bar = el("div", "ds-bar"); bar.id = "ds-bar"; bar.innerHTML = "<i class=\"u\"></i><i class=\"o\"></i><b></b>"; $("#drawer-settings .ds-text").append(bar); }
    bar.style.setProperty("--lim", `${(ent / total) * 100}%`);
    bar.querySelector(".u").style.width = `${(Math.min(q.usedRequests, ent) / total) * 100}%`;
    bar.querySelector(".o").style.cssText = `left:var(--lim);width:${(Math.max(0, Math.min(q.usedRequests - ent, extra)) / total) * 100}%`;
    bar.title = extra ? `Inklusive ${Math.round(ent)}, danach bis ${Math.round(extra)} zusätzlich erlaubt` : "";
    s.textContent = `${Math.round(q.usedRequests).toLocaleString("de-DE")} / ${Math.round(q.entitlementRequests).toLocaleString("de-DE")} · Reset am ${d} (in ${days} Tagen)`;
  } catch {}
}

function settingsSheet() {
  openSheet((sh) => {
    const seg = (title, opts, cur, set) => {
      sh.append(el("div", "sec", title));
      const g = el("div", "seg");
      for (const [k, label] of Object.entries(opts)) {
        const b = el("button", k === cur ? "on" : "", label); b.type = "button";
        b.onclick = () => { set(k); settingsSheet(); };
        g.append(b);
      }
      sh.append(g);
    };
    const toggle = (icon, label, sub, key, def) => item(icon, label, sub, () => { setPref(key, pref(key, def) === "1" ? "0" : "1"); applyPrefs(); settingsSheet(); }, pref(key, def) === "1");
    sh.append(el("h3", "", "Einstellungen"));
    if (S.me.full) sh.append(item("🧩", "Einrichtung", "E-Mail, Kalender, Dateien, Fotos …", () => { closeSheet(); openWizard(false); }), el("hr"));
    sh.append(el("div", "sec", "Darstellung"));
    seg("Design", THEMES, localStorage.getItem("theme") || "system", (k) => { localStorage.setItem("theme", k); applyTheme(); });
    seg("Schriftgröße", FONTS, pref("fs", "m"), (k) => { setPref("fs", k); applyPrefs(); });
    sh.append(el("div", "sec", "Akzentfarbe"));
    const sw = el("div", "swatches");
    for (const [k, [label, col]] of Object.entries(ACCENTS)) {
      const b = el("button", k === pref("accent", "green") ? "on" : ""); b.type = "button"; b.style.background = col; b.setAttribute("aria-label", label);
      b.onclick = () => { setPref("accent", k); applyPrefs(); settingsSheet(); };
      sw.append(b);
    }
    sh.append(sw, el("hr"));
    sh.append(el("div", "sec", "Chat"));
    sh.append(
      toggle("↵", "Enter sendet", "Am Computer; Umschalt+Enter = Zeilenumbruch", "enter", "1"),
      toggle("💡", "Schnellvorschläge", "Knöpfe auf dem Startbildschirm", "quick", "1"),
      toggle("⏳", "Statusanzeige ausführlich", "Zeigt, woran die KI gerade arbeitet", "status", "1"),
      el("hr"),
      item("🧠", "KI-Modell", S.me?.modelName || null, () => modelSheet()),
      ...(S.me?.full ? [item("✍️", "Eigene Anweisungen", "Stil und Arbeitsweise der KI", () => instrSheet())] : []),
      el("hr"),
    );
    sh.append(el("div", "sec", "Benachrichtigungen"));
    sh.append(
      item("🔔", "Benachrichtigungen", pushLabel(), () => pushSheet()),
      item("📨", "Testbenachrichtigung senden", "Kommt nach 6 Sekunden – App vorher schließen", async () => {
        if (!pushOn) return toast("Erst Benachrichtigungen aktivieren");
        const r = await post("/api/push/test").catch(() => null);
        toast(r?.ok ? "Test kommt in 6 Sekunden – App jetzt schließen" : "Test fehlgeschlagen");
      }),
      el("hr"),
    );
    sh.append(el("div", "sec", "Konto"));
    sh.append(
      item("👤", S.me?.name || "Profil", "Namen ändern", () => nameSheet()),
      item("📱", "Weiteres Gerät koppeln", "QR-Code zum Anmelden scannen", () => qrSheet()),
      item("🖥️", "Meine Geräte", "Wo du angemeldet bist (Heimnetz oder Tunnel)", () => devicesSheet()),
      item("🔑", "Zugriffstoken", "Neues Token erzeugen und kopieren", () => tokenSheet()),
      item("🚪", "Dieses Gerät abmelden", "Danach brauchst du einen neuen Kopplungslink", async () => { if (!confirm("Dieses Gerät abmelden? Zum erneuten Anmelden brauchst du einen neuen Kopplungslink.")) return; closeSheet(); await post("/api/logout").catch(() => {}); location.reload(); }),
    );
  });
}
function devicesSheet() {
  openSheet(async (sh) => {
    sh.append(el("h3", "", "Meine Geräte"));
    const r = await api("/api/devices");
    const j = await r.json().catch(() => ({}));
    for (const d of j.devices ?? []) {
      const ua = d.ua || "";
      const name = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Gerät";
      const when = new Date(d.last).toLocaleString("de-DE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      sh.append(item(d.via === "tunnel" ? "🌐" : "🏠", name + (d.current ? " (dieses Gerät)" : ""), `${d.via === "tunnel" ? "Über Tunnel" : "Heimnetz"} · zuletzt ${when}`, () => {}));
    }
  });
}
function nameSheet() {
  openSheet((sh) => {
    sh.append(el("h3", "", "Dein Name"));
    const inp = el("input", "sheet-input"); inp.type = "text"; inp.maxLength = 40; inp.value = S.me?.name || ""; inp.autocomplete = "off";
    const save = el("button", "chip primary", "Speichern"); save.type = "button";
    const row = el("div", "sheet-row"); row.append(inp, save); sh.append(row);
    save.onclick = async () => {
      const r = await post("/api/me/name", { name: inp.value }).catch(() => null);
      if (!r?.ok) return toast("Name konnte nicht gespeichert werden");
      S.me.name = (await r.json()).name; $("#greeting").textContent = greeting(); updateTitle(); toast("Name gespeichert"); settingsSheet();
    };
    inp.onkeydown = (e) => { if (e.key === "Enter") save.click(); };
    setTimeout(() => inp.focus(), 50);
  });
}
function qrSheet(remote) {
  const tun = S.me?.tunnelUrl;
  if (remote === undefined) remote = !!tun && location.origin === tun;
  openSheet(async (sh) => {
    sh.append(el("h3", "", "Weiteres Gerät koppeln"));
    if (tun) {
      const g = el("div", "seg");
      for (const [r, label] of [[true, "Unterwegs (ngrok)"], [false, "Heimnetz"]]) {
        const b = el("button", r === remote ? "on" : "", label); b.type = "button"; b.onclick = () => qrSheet(r); g.append(b);
      }
      sh.append(g);
    }
    sh.append(el("p", "sheet-note", remote && tun
      ? "Das Gerät wird über die öffentliche Adresse gekoppelt und funktioniert danach überall (auch zu Hause, mit Internet)."
      : "Das Gerät wird über das Heimnetz gekoppelt und funktioniert danach nur zu Hause oder per WireGuard."));
    const box = el("div", "qr-box", "Wird erzeugt…"); sh.append(box);
    const r = await post("/api/pair/new", { origin: location.origin, remote: !!(remote && tun) }).catch(() => null);
    if (!r?.ok) { box.textContent = "Code konnte nicht erzeugt werden"; return; }
    const { link, svg, minutes } = await r.json();
    box.innerHTML = svg;
    const note = el("p", "sheet-note", `Gilt nur ${minutes} Minuten und kann einmal eingelöst werden.`);
    const cp = el("button", "chip", "Link kopieren"); cp.type = "button";
    cp.onclick = async () => { await copy(link); cp.textContent = "Kopiert ✓"; };
    const nw = el("button", "chip", "Neuen Code erzeugen"); nw.type = "button"; nw.onclick = () => qrSheet(remote);
    sh.append(note, cp, nw);
  });
}
function tokenSheet() {
  openSheet((sh) => {
    sh.append(el("h3", "", "Zugriffstoken"));
    sh.append(el("p", "sheet-note", "Das bestehende Token wird nur als Prüfsumme gespeichert und lässt sich nicht anzeigen. Du kannst ein neues erzeugen: Es ersetzt das alte, damit meldest du neue Geräte an. Bereits angemeldete Geräte bleiben angemeldet."));
    const go = el("button", "chip primary", "Neues Token erzeugen"); go.type = "button";
    sh.append(go);
    go.onclick = async () => {
      go.disabled = true;
      const r = await post("/api/token/new").catch(() => null);
      if (!r?.ok) { go.disabled = false; return toast("Token konnte nicht erzeugt werden"); }
      const { token } = await r.json();
      go.remove();
      const box = el("div", "token-box"); box.textContent = token;
      const cp = el("button", "chip", "Kopieren"); cp.type = "button";
      cp.onclick = async () => { await copy(token); cp.textContent = "Kopiert ✓"; };
      sh.append(box, cp, el("p", "sheet-note", "Wird nur jetzt angezeigt. Nicht weitergeben."));
    };
  });
}
async function modelSheet() {
  const r = await api("/api/models").catch(() => null);
  if (!r?.ok) return toast("Modellliste nicht verfügbar");
  const { current, models } = await r.json();
  openSheet((sh) => {
    sh.append(el("h3", "", "KI-Modell"));
    sh.append(item("✨", "Auto", "Wählt selbst das passende Modell", () => pick("auto"), current === "auto"));
    models.filter((m) => m.id !== "auto").forEach((m) => sh.append(item("•", m.name, null, () => pick(m.id), current === m.id)));
  });
  async function pick(id) {
    closeSheet();
    const rr = await post("/api/model", { id }).catch(() => null);
    toast(rr?.ok ? "Modell gewechselt" : "Wechsel fehlgeschlagen");
    if (rr?.ok) { const me = await (await api("/api/me")).json(); Object.assign(S.me, me); updateTitle(); }
  }
}

S.fact = localStorage.getItem("mw-fact") !== "0";
const paintFact = () => { const b = $("#btn-fact"); b.classList.toggle("on", S.fact); b.setAttribute("aria-pressed", S.fact); };
$("#btn-fact").onclick = () => { S.fact = !S.fact; localStorage.setItem("mw-fact", S.fact ? "1" : "0"); paintFact(); toast(S.fact ? "Faktencheck an: Antworten werden im Web geprüft" : "Faktencheck aus"); };
paintFact();
async function instrSheet() {
  const r = await api("/api/instructions").catch(() => null);
  if (!r?.ok) return toast("Anweisungen nicht verfügbar");
  const d = await r.json();
  openSheet((sh) => {
    sh.append(el("h3", "", "Eigene Anweisungen"));
    sh.append(el("p", "wz-lead", "Gilt für alle deine Gespräche und bestimmt Stil und Arbeitsweise der KI. Rechte, Freigaben und Sicherheitsregeln ändert das nie. Keine Passwörter eintragen."));
    const ta = el("textarea", "instr-ta"); ta.value = d.text; ta.rows = 14; ta.maxLength = d.max; ta.spellcheck = false;
    const cnt = el("small", "instr-cnt"); const upd = () => { cnt.textContent = `${ta.value.length} / ${d.max}`; }; ta.oninput = upd; upd();
    const row = el("div", "chips");
    const save = el("button", "chip primary", "Speichern"); save.type = "button";
    save.onclick = async () => {
      save.disabled = true;
      const rr = await post("/api/instructions", { text: ta.value }).catch(() => null);
      save.disabled = false;
      if (rr?.ok) { closeSheet(); toast("Gespeichert – gilt ab der nächsten Antwort"); } else toast((await rr?.json().catch(() => ({})))?.error || "Speichern fehlgeschlagen");
    };
    const reset = el("button", "chip", "Voreinstellung"); reset.type = "button";
    reset.onclick = async () => {
      const rr = await post("/api/instructions", { reset: true }).catch(() => null);
      if (rr?.ok) { closeSheet(); toast("Voreinstellung wiederhergestellt"); } else toast("Zurücksetzen fehlgeschlagen");
    };
    row.append(save, reset);
    sh.append(ta, cnt, row);
  });
}
const EFF_S = { "": "", low: "N", medium: "M", high: "H", xhigh: "H+" };
const EFF = { "": "Automatisch", low: "Niedrig", medium: "Mittel", high: "Hoch", xhigh: "Sehr hoch" };
const EFF_SUB = { "": "Das Modell entscheidet selbst", low: "Schnell, für einfache Fragen", medium: "Ausgewogen", high: "Gründlicher, langsamer", xhigh: "Maximal gründlich, am langsamsten" };
async function loadEffort() {
  try { S.effort = (await (await api("/api/effort")).json()).effort ?? ""; } catch { S.effort = S.effort ?? ""; }
  $("#effort-lbl").textContent = EFF[S.effort] ?? "Automatisch"; $("#btn-effort").dataset.s = EFF_S[S.effort] ?? "";
}
$("#btn-effort").onclick = () => openSheet((sh) => {
  sh.append(el("h3", "", "Denkaufwand"));
  if (S.me?.model === "auto") sh.append(el("p", "wz-lead", "Im Modus „Auto“ wählt die KI den Aufwand selbst. Die Einstellung gilt, sobald du ein festes Modell wählst."));
  for (const k of Object.keys(EFF)) sh.append(item("🧠", EFF[k], EFF_SUB[k], async () => {
    closeSheet();
    const r = await post("/api/effort", { effort: k }).catch(() => null);
    if (!r?.ok) return toast("Wechsel fehlgeschlagen");
    const j = await r.json().catch(() => ({}));
    S.effort = k; $("#effort-lbl").textContent = EFF[k]; $("#btn-effort").dataset.s = EFF_S[k];
    toast(j.auto && k ? "Gespeichert – wirkt nur bei fest gewähltem Modell (nicht Auto)" : j.applied === false ? "Gespeichert – wirkt bei einigen Modellen nicht" : "Denkaufwand: " + EFF[k]);
  }, (S.effort ?? "") === k));
});

// ---- Push ----
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
let pushOn = false;
async function refreshPush() {
  try { const reg = await navigator.serviceWorker.ready; pushOn = !!(await reg.pushManager.getSubscription()) && Notification.permission === "granted"; } catch { pushOn = false; }
}
const pushLabel = () => (!window.isSecureContext ? "Braucht HTTPS (noch nicht eingerichtet)" : !("PushManager" in window) ? (standalone ? "Nicht unterstützt" : "Erst zum Home-Bildschirm hinzufügen") : pushOn ? "Aktiv – tippen zum Ausschalten" : "Aus – tippen zum Einschalten");
async function autoPush() {
  try {
    if (!window.isSecureContext || !("PushManager" in window) || !("Notification" in window) || Notification.permission === "denied") return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === "granted") {
      post("/api/push", { subscription: sub.toJSON() }).catch(() => {});
      return;
    }
    if (Notification.permission === "granted") { await togglePush(); await refreshPush(); return; }
    if (localStorage.getItem("mw-push-later") > String(Date.now())) return;
    const bar = el("div", "install-hint");
    const txt = el("div", "ih-text");
    txt.innerHTML = "<b>Benachrichtigungen einschalten</b><span>Damit Antworten, Erinnerungen und Briefings auch ankommen, wenn die App zu ist.</span>";
    const b = el("button", "ih-btn", "Einschalten"); b.type = "button";
    b.onclick = async () => { const m = await togglePush(); await refreshPush(); bar.remove(); toast(m); };
    const x = el("button", "ih-x", "✕"); x.type = "button"; x.setAttribute("aria-label", "Später");
    x.onclick = () => { localStorage.setItem("mw-push-later", String(Date.now() + 3 * 86400000)); bar.remove(); };
    bar.append(txt, b, x);
    $("#scroll").before(bar);
  } catch { /* ohne Push weiter */ }
}
async function pushSheet() {
  const lines = [];
  const L = (k, v) => lines.push(`${k}: ${v}`);
  L("Installiert (Standalone)", standalone ? "ja" : "NEIN");
  L("HTTPS", window.isSecureContext ? "ja" : "NEIN");
  L("PushManager", "PushManager" in window ? "ja" : "NEIN");
  L("Berechtigung", "Notification" in window ? Notification.permission : "nicht verfügbar");
  L("Manifest", document.querySelector('link[rel=manifest]') ? "eingebunden" : "FEHLT");
  let reg = null;
  try { reg = await navigator.serviceWorker.getRegistration(); } catch {}
  L("Service Worker", reg ? (reg.active ? "aktiv" : "registriert, nicht aktiv") : "NICHT registriert");
  let sub = null;
  try { sub = reg ? await reg.pushManager.getSubscription() : null; } catch (e) { L("Abo-Abfrage", String(e?.message ?? e)); }
  L("Abo auf dem Gerät", sub ? "ja" : "nein");
  openSheet((sh) => {
    sh.append(el("h3", "", "Benachrichtigungen"));
    const pre = el("pre", "diag"); pre.textContent = lines.join("\n"); sh.append(pre);
    const out = el("p", "sheet-note", ""); sh.append(out);
    const b = el("button", "cat-opt", `<span class="cat-ico">${sub ? "🔕" : "🔔"}</span><span><b>${sub ? "Ausschalten" : "Einschalten"}</b></span>`);
    b.type = "button";
    b.onclick = async () => { out.textContent = "Bitte warten …"; out.textContent = await togglePush(); await refreshPush(); };
    sh.append(b);
  });
}
async function togglePush() {
  const wait = (p, ms, msg) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(msg)), ms))]);
  try {
    if (!window.isSecureContext) return ("Push braucht HTTPS mit vertrauenswürdigem Zertifikat");
    if (!("PushManager" in window)) return (standalone ? "Push wird hier nicht unterstützt (Manifest fehlt?)" : "Teilen → „Zum Home-Bildschirm“, dann die App von dort öffnen");
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) reg = await wait(navigator.serviceWorker.register("/sw.js"), 6000, "Service Worker nicht registriert");
    reg = await wait(navigator.serviceWorker.ready, 6000, "Service Worker startet nicht");
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await api("/api/push", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => {});
      await sub.unsubscribe();
      pushOn = false;
      return ("Benachrichtigungen aus");
    }
    if (Notification.permission === "denied") return ("In iOS blockiert: Einstellungen → Mitteilungen → mintos erlauben");
    const perm = await wait(Notification.requestPermission(), 30000, "Keine Antwort auf die Berechtigungsabfrage");
    if (perm !== "granted") return ("Benachrichtigungen wurden nicht erlaubt (" + perm + ")");
    const { key } = await (await api("/api/vapid")).json();
    const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/"));
    const appKey = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const ns = await wait(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey }), 15000, "Anmeldung bei Apple dauert zu lange");
    const r = await post("/api/push", { subscription: ns.toJSON() });
    pushOn = r.ok;
    return (r.ok ? "Benachrichtigungen an" : "Anmeldung fehlgeschlagen");
  } catch (e) {
    return ("Push-Fehler: " + String(e?.message ?? e).slice(0, 90));
  }
}

// ---- Start / Anmeldung ----
function showLogin(msg) {
  $("#app").hidden = true; $("#login").hidden = false;
  if (msg) $("#login-msg").textContent = msg;
  S.es?.close(); S.me = null;
  signupInit();
}
async function signupInit() {
  const f = $("#signup-form");
  const r = await fetch("/api/signup", { credentials: "same-origin" }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  f.hidden = !j?.open;
  if (j?.open) $("#signup-msg").textContent = j.first ? "Noch kein Profil vorhanden: Lege das erste an. Du wirst Besitzer." : "Noch kein Profil? Lege hier dein eigenes an (nur im Heimnetz).";
}
$("#signup-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#signup-name").value.trim();
  if (!name) return;
  const r = await fetch("/api/signup", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-MW": "1" }, body: JSON.stringify({ name }) }).catch(() => null);
  if (!r?.ok) return toast((await r?.json().catch(() => ({})))?.error || "Anlegen fehlgeschlagen");
  $("#signup-name").value = "";
  boot();
});
function greeting() {
  const h = new Date().getHours();
  const g = h >= 5 && h < 11 ? "Guten Morgen" : h >= 11 && h < 18 ? "Guten Tag" : h >= 18 ? "Guten Abend" : "Hallo";
  return `${g}, ${(S.me.name || "").split(" ")[0]}`;
}
const pairWith = (code) => fetch("/api/pair", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-MW": "1" }, body: JSON.stringify({ code }) });
$("#token-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = $("#token").value.trim();
  if (!code) return;
  const r = await pairWith(code).catch(() => null);
  if (!r?.ok) return toast((await r?.json().catch(() => ({})))?.error || "Anmeldung fehlgeschlagen");
  $("#token").value = "";
  boot();
});
const MAIL_Q = "Fasse meine wichtigen Mails der letzten Tage zusammen: Suche die ungelesenen und neueren Mails im Posteingang (search_mails, bei Bedarf read_mail), lasse Werbung und Newsletter weg und nenne je wichtiger Mail Absender, Betreff und in einem Satz den Inhalt. Biete danach bei Mails, die eine Antwort brauchen, einen Antwortentwurf an; gesendet wird nur nach meiner Freigabe.";
const QUICK = {
  allgemein: [["Menü"], ["Was steht heute an?"], ["Wie ist der Serverstatus?"], ["MAIL"]],
  code: [["Hilf mir, einen Fehler zu finden"], ["Schreibe ein kleines Skript für …"], ["Erkläre mir diesen Code"], ["Reviewe meinen Code"]],
  wissen: [["Hilf mir, eine Gliederung zu erstellen"], ["Recherchiere Literatur zu …"], ["Wie zitiere ich richtig?"], ["Überarbeite meinen Text wissenschaftlich"]],
  geist: [["Hilf mir bei einer Argumentation"], ["Erkläre mir einen Text oder Begriff"], ["Gib mir Feedback zu meinem Essay"], ["Vergleiche zwei Positionen"]],
  buero: [["Schreibe einen Brief"], ["Formuliere eine Mail"], ["Erstelle ein Dokument"], ["MAIL"]],
  haus: [["Wie ist der Serverstatus?"], ["Wie hoch ist der Stromverbrauch heute?"], ["Wie läuft die Wärmepumpe?"], ["Was zeigt Home Assistant gerade?"]],
  recherche: [["Recherchiere im Web zu …"], ["Vergleiche … und …"], ["Was gibt es Neues zu …?"], ["Fasse diese Webseite zusammen: "]],
  lernen: [["Erkläre mir … einfach"], ["Frage mich Vokabeln/Wissen ab"], ["Gib mir Übungsaufgaben zu …"], ["Zeige mir ein Beispiel"]],
};
function renderQuick() {
  const q = $("#quick"); if (!q) return;
  const cat = S.convs?.find((c) => c.id === S.cur)?.cat ?? S.newCat ?? "allgemein";
  const key = cat + "|" + !!S.me?.mail;
  if (q.dataset.key === key) return;
  q.dataset.key = key; q.innerHTML = "";
  for (const [t, m] of QUICK[cat] ?? QUICK.allgemein) {
    if (t === "MAIL") { if (!S.me?.mail) continue; }
    const label = t === "MAIL" ? "📧 Wichtige Mails" : t;
    const msg = t === "MAIL" ? MAIL_Q : m ?? t;
    const b = el("button", "chip", esc(label)); b.type = "button";
    b.onclick = () => { if (/(…|: )$|…/.test(msg)) { const inp = $("#input"); if (inp) { inp.value = msg.replace(/…\s*$/, ""); inp.focus(); inp.dispatchEvent(new Event("input")); } } else send(msg); };
    q.append(b);
  }
}
async function start() {
  const m = location.hash.match(/pair=([\w-]+)/);
  if (m) {
    history.replaceState(null, "", location.pathname);
    const r = await pairWith(m[1]);
    if (!r.ok) return showLogin((await r.json().catch(() => ({}))).error || "Kopplung fehlgeschlagen");
  }
  const r = await fetch("/api/me", { credentials: "same-origin" });
  if (r.status === 401) return showLogin();
  if (!r.ok) throw new Error("Server " + r.status);
  S.me = await r.json();
  $("#reconnect")?.remove();
  $("#login").hidden = true; $("#app").hidden = false;
  $("#greeting").textContent = greeting();
  const hd = location.hash.match(/c=((?:dm|g)-[a-f0-9]+)/);
  const hc = hd ? null : location.hash.match(/c=([a-f0-9]+)/);
  if (hc) { S.cur = hc[1]; history.replaceState(null, "", location.pathname); } else S.cur = localStorage.getItem("mw-cur");
  $("#attach").hidden = !S.me.full;
  applyPrefs();
  connect();
  loadEffort();
  refreshPush();
  if (standalone) autoPush(); else installHint();
  rmLoad();
  if (hd) { history.replaceState(null, "", location.pathname); rmOpen(hd[1]); }
  if (S.me.full && !S.me.setupDone) openWizard(true);
}

let installEv = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEv = e; });
function installHint() {
  if (standalone || localStorage.getItem("mw-install-hide")) return;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const bar = el("div", "install-hint");
  const txt = el("div", "ih-text");
  txt.innerHTML = ios
    ? "<b>Als App installieren</b><span>Tippe unten auf <em>Teilen</em> (□↑), dann auf <em>Zum Home-Bildschirm</em>. Danach von dort öffnen.</span>"
    : /windows/i.test(navigator.userAgent) && !window.isSecureContext
    ? "<b>Installation braucht HTTPS</b><span>Die Adresse ist nicht „sicher“, daher bietet Edge/Chrome keine Installation an. Lösung: Zertifikat installieren und <em>https://192.168.1.68:8443</em> öffnen, danach Menü → <em>App installieren</em>.</span>"
    : "<b>Als App installieren</b><span>Browser-Menü → <em>App installieren</em> bzw. <em>Zum Startbildschirm</em>.</span>";
  const x = el("button", "ih-x", "✕"); x.type = "button"; x.setAttribute("aria-label", "Schließen");
  x.onclick = () => { localStorage.setItem("mw-install-hide", "1"); bar.remove(); };
  bar.append(txt);
  if (installEv) {
    const b = el("button", "ih-btn", "Installieren"); b.type = "button";
    b.onclick = async () => { installEv.prompt(); await installEv.userChoice.catch(() => {}); bar.remove(); };
    bar.append(b);
  }
  bar.append(x);
  $("#scroll").before(bar);
}
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("SW:", e));
window.addEventListener("resize", () => { if (S.stick) toBottom(true); });
let bootTries = 0;
// Netzwerkfehler und Serverfehler (z. B. beim Neustart des Bots) sind kein Grund zum Neu-Koppeln: Anmeldung bleibt gültig, es wird erneut versucht
const boot = () => start().then(() => { bootTries = 0; }).catch(() => {
  if (!$("#reconnect")) {
    const o = el("div", "", "Verbindung wird hergestellt …");
    o.id = "reconnect";
    o.style.cssText = "position:fixed;inset:0;z-index:99;display:flex;align-items:center;justify-content:center;background:var(--bg,#1b1b1b);color:inherit;font:inherit;text-align:center;padding:24px";
    document.body.append(o);
  }
  setTimeout(boot, Math.min(10000, 2000 + 1000 * bootTries++));
});
window.addEventListener("hashchange", () => { if (/pair=/.test(location.hash)) boot(); });
boot();
for (const ev of ["gesturestart", "gesturechange"]) document.addEventListener(ev, (e) => e.preventDefault());
