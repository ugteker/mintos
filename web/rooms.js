"use strict";
// Gemeinsame Räume: Direktnachrichten und Gruppen, optional mit KI (@mintos).
const R = { items: [], people: [], id: null, info: null, msgs: [], reads: {}, ai: null };

const rmName = (pid) => (pid === S.me.id ? "Du" : (R.info?.members.find((m) => m.id === pid)?.name ?? R.people.find((q) => q.id === pid)?.name ?? ""));
function rmBadge() {
  const n = R.items.reduce((s, x) => s + (x.unread || 0), 0);
  $("#btn-drawer")?.classList.toggle("has-dm", n > 0);
}
async function rmLoad() {
  try {
    const r = await api("/api/rooms/list");
    if (r.ok) { const j = await r.json(); R.items = j.items; R.people = j.people; }
  } catch { /* offline */ }
  rmRenderList(); rmBadge();
}
function rmRenderList() {
  let box = $("#drawer-people");
  if (!box) { box = el("div"); box.id = "drawer-people"; $("#drawer-list").after(box); }
  box.innerHTML = "";
  const head = el("div", "dp-head", "Personen &amp; Gruppen");
  const plus = el("button", "dp-plus", "＋ Gruppe"); plus.type = "button"; plus.onclick = () => rmNewGroup();
  head.append(plus); box.append(head);
  for (const q of R.items) {
    const ico = q.kind === "group" ? "👥" : esc(q.title.slice(0, 1).toUpperCase());
    const b = el("button", "dp-item", `<span class="dp-av">${ico}</span><span class="dp-t"><b>${esc(q.title)}</b><small>${q.last ? esc(q.last.text) : q.kind === "group" ? esc((q.members ?? []).join(", ")) : "Nachricht schreiben"}</small></span>${q.unread ? `<i class="dp-n">${q.unread}</i>` : ""}`);
    b.type = "button";
    if (S.room === q.id) b.classList.add("cur");
    b.onclick = () => rmOpen(q.id);
    box.append(b);
  }
}
function rmBubble(m) {
  if (m.from === "system") return el("div", "dm-day", esc(m.text));
  const mine = m.from === S.me.id, isAi = m.from === "mintos", group = R.info?.kind === "group";
  const d = el("div", `dm-msg${mine ? " mine" : ""}${isAi ? " ai" : ""}`);
  if (isAi) {
    d.append(el("div", "dm-ai-head", `🦉 mintos · für ${esc(rmName(m.via))}`), renderMd(m.text));
  } else {
    if (group && !mine) d.append(el("div", "dm-ai-head", esc(rmName(m.from))));
    if (m.text) { const t = el("div", "dm-text"); t.textContent = m.text; d.append(t); }
  }
  for (const f of m.files ?? []) d.append(fileEl({ ...f, room: R.id }));
  d.append(el("small", "", new Date(m.ts).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })));
  return d;
}
function rmRenderMsgs(force) {
  const box = $("#dm-list");
  if (!box) return;
  const near = nearBottom();
  box.innerHTML = "";
  let day = "";
  for (const m of R.msgs) {
    const dd = new Date(m.ts).toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "short" });
    if (dd !== day) { day = dd; box.append(el("div", "dm-day", esc(dd))); }
    box.append(rmBubble(m));
  }
  const lastMine = [...R.msgs].reverse().find((m) => m.from === S.me.id);
  const others = Object.entries(R.reads).filter(([pid]) => pid !== S.me.id);
  if (lastMine && others.length && others.every(([, ts]) => ts >= lastMine.ts)) box.append(el("div", "dm-seen", "Gelesen"));
  if (R.ai) box.append(rmAiCard());
  if (!R.msgs.length) box.append(el("div", "dm-day", `Noch keine Nachrichten in „${esc(R.info?.title ?? "")}“`));
  if (force || near) requestAnimationFrame(() => (scroller.scrollTop = scroller.scrollHeight));
}
function rmBar() {
  let bar = $("#rm-bar");
  if (!bar) { bar = el("button", "rm-bar"); bar.id = "rm-bar"; bar.type = "button"; bar.onclick = rmInfo; $("#dm-list").before(bar); }
  const i = R.info;
  bar.hidden = !i;
  if (!i) return;
  bar.innerHTML = `<span>${i.kind === "group" ? "👥" : "💬"} ${esc(i.members.map((m) => (m.id === S.me.id ? "Du" : m.name)).join(", "))}${i.ai ? " · 🦉 mintos" : ""}</span><b>⋯</b>`;
}
async function rmOpen(id) {
  const r = await api(`/api/rooms/history?room=${encodeURIComponent(id)}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return toast(j.error || "Fehler");
  Object.assign(R, { id, info: j.info, msgs: j.messages, reads: j.reads, ai: null });
  S.cur = null; S.busy = false; S.msgs = []; S.room = id;
  closeDrawer();
  let box = $("#dm-list");
  if (!box) { box = el("div"); box.id = "dm-list"; list.after(box); }
  box.hidden = false; list.hidden = true; $("#empty").hidden = true;
  input.placeholder = `Nachricht an ${j.info.title}${j.info.ai ? " (@mintos ruft die KI)" : ""}`;
  $(".hint").hidden = true;
  $("#model-line").hidden = true;
  updateTitle(); updateSend(); rmBar(); rmRenderList(); renderDrawer();
  rmRenderMsgs(true);
  rmMarkRead();
}
function rmAiCard() {
  const a = R.ai, c = el("div", "dm-aicard");
  if (a.state === "approval") {
    c.append(el("div", "lead", "🔐 Freigabe nötig"), Object.assign(el("div", "txt"), { textContent: a.text ?? "" }));
    const row = el("div", "chips");
    const yes = el("button", "chip primary", "Erlauben"), no = el("button", "chip", "Ablehnen");
    yes.type = no.type = "button";
    yes.onclick = () => post("/api/approve", { id: a.id, ok: true }).catch(() => toast("Fehler"));
    no.onclick = () => post("/api/approve", { id: a.id, ok: false }).catch(() => toast("Fehler"));
    row.append(yes, no); c.append(row);
  } else {
    c.append(el("span", "dots", "<i></i><i></i><i></i>"), el("span", "", " mintos arbeitet …"));
    if (a.cid) { const b = el("button", "chip", "Details / Freigaben"); b.type = "button"; b.onclick = () => openConv(a.cid); c.append(b); }
  }
  return c;
}
function rmLeave() {
  if (!S.room) return;
  S.room = null; R.id = null; R.info = null;
  const box = $("#dm-list"); if (box) box.hidden = true;
  const bar = $("#rm-bar"); if (bar) bar.hidden = true;
  list.hidden = false;
  input.placeholder = "Schreib mir etwas";
  $(".hint").hidden = false;
  $("#model-line").hidden = false;
  rmRenderList();
}
async function rmSend(text, files) {
  const r = await post("/api/rooms/send", { room: R.id, text, files }).catch(() => null);
  const j = await r?.json().catch(() => ({}));
  if (!r || !r.ok) return toast(j?.error || "Senden fehlgeschlagen");
  if (!R.msgs.some((x) => x.id === j.msg.id)) { R.msgs.push(j.msg); rmRenderMsgs(true); }
  if (j.note) toast(j.note);
}
const rmOpenNow = () => S.room && R.id && document.visibilityState === "visible";
function rmMarkRead() { if (rmOpenNow()) post("/api/rooms/read", { room: R.id }).catch(() => {}); }
document.addEventListener("visibilitychange", rmMarkRead);

async function rmRefreshInfo() {
  const r = await api(`/api/rooms/history?room=${encodeURIComponent(R.id)}`);
  if (r.status === 404) { rmLeave(); S.cur = null; await openConv(pickDefault()); return; }
  if (!r.ok) return;
  const j = await r.json();
  R.info = j.info; R.reads = j.reads;
  updateTitle(); rmBar(); rmRenderMsgs();
}
function rmEvent(type, d) {
  if (type === "rmai") {
    if (S.room && d.room === R.id) { R.ai = d.state === "done" ? null : d; rmRenderMsgs(true); }
    return;
  }
  if (type === "rmread") { if (S.room && d.room === R.id) { R.reads[d.who] = d.ts; rmRenderMsgs(); } return; }
  if (type === "rmmeta") { if (S.room && d.room === R.id) rmRefreshInfo(); rmLoad(); return; }
  if (type === "rm") {
    if (S.room && d.room === R.id && !R.msgs.some((x) => x.id === d.msg.id)) { R.msgs.push(d.msg); rmRenderMsgs(); if (d.msg.from !== S.me.id) rmMarkRead(); }
    rmLoad();
  }
}

// Sheets
async function rmCall(path, body, okMsg) {
  const r = await post(`/api/rooms/${path}`, body).catch(() => null);
  const j = await r?.json().catch(() => ({}));
  if (!r || !r.ok) { toast(j?.error || "Fehler"); return null; }
  if (okMsg) toast(okMsg);
  return j;
}
function rmHistoryChoice(title, sub, fn) {
  openSheet((sh) => {
    sh.append(el("h3", "", esc(title)), el("p", "sheet-sub", esc(sub)),
      item("📜", "Bisherigen Verlauf mitteilen", "Sieht auch alles, was bereits geschrieben wurde", () => { closeSheet(); fn(true); }),
      item("🆕", "Nur neue Nachrichten", "Sieht erst, was ab jetzt geschrieben wird", () => { closeSheet(); fn(false); }));
  });
}
function rmInfo() {
  const i = R.info;
  if (!i) return;
  openSheet((sh) => {
    sh.append(el("h3", "", esc(i.title)));
    for (const m of i.members) {
      const row = item(m.id === S.me.id ? "🙂" : "👤", m.id === S.me.id ? `${m.name} (du)` : m.name, m.fresh ? "sieht nur Nachrichten ab Beitritt" : "sieht den ganzen Verlauf", null);
      if (i.kind === "group" && i.creator === S.me.id && m.id !== S.me.id) {
        row.onclick = () => { if (confirm(`${m.name} entfernen?`)) { closeSheet(); rmCall("remove", { room: R.id, person: m.id }); } };
      }
      sh.append(row);
    }
    sh.append(el("hr"));
    const free = R.people.filter((q) => !i.members.some((m) => m.id === q.id));
    if (free.length) sh.append(item("➕", "Person hinzufügen", i.kind === "dm" ? "Aus dem Chat wird eine Gruppe" : null, () => rmPickPerson(free)));
    if (i.ai) sh.append(item("🦉", "mintos entfernen", null, () => { closeSheet(); rmCall("ai", { room: R.id, on: false }); }));
    else sh.append(item("🦉", "mintos hinzufügen", "Ruf ihn im Chat mit @mintos", () => rmHistoryChoice("mintos hinzufügen", "Soll mintos den bisherigen Verlauf kennen?", (h) => rmCall("ai", { room: R.id, on: true, history: h }))));
    if (i.kind === "group") {
      sh.append(item("✏️", "Gruppe umbenennen", null, () => { const t = prompt("Neuer Name", i.title); if (t) { closeSheet(); rmCall("rename", { room: R.id, title: t }); } }),
        item("🚪", "Gruppe verlassen", null, () => { if (confirm("Gruppe verlassen?")) { closeSheet(); rmCall("leave", { room: R.id }); } }));
    }
  });
}
function rmPickPerson(free) {
  openSheet((sh) => {
    sh.append(el("h3", "", "Wen hinzufügen?"));
    for (const q of free) {
      sh.append(item("👤", q.name, null, () => rmHistoryChoice(`${q.name} hinzufügen`, "Soll die Person den bisherigen Verlauf sehen?", async (h) => {
        const j = await rmCall("add", { room: R.id, person: q.id, history: h });
        if (j && j.room !== R.id) rmOpen(j.room); else rmRefreshInfo();
      })));
    }
  });
}
// conv: optionales KI-Gespräch, dessen sichtbarer Text geteilt werden kann
function rmNewGroup(conv) {
  openSheet((sh) => {
    sh.append(el("h3", "", conv ? "Mit Person teilen" : "Neue Gruppe"));
    const title = el("input", "rm-in"); title.placeholder = "Name der Gruppe"; title.maxLength = 60;
    sh.append(title);
    const boxes = [];
    for (const q of R.people) {
      const l = el("label", "rm-chk"); const c = el("input"); c.type = "checkbox"; c.value = q.id;
      l.append(c, document.createTextNode(" " + q.name)); sh.append(l); boxes.push(c);
    }
    const ai = el("input"); ai.type = "checkbox"; ai.checked = !!conv;
    const la = el("label", "rm-chk"); la.append(ai, document.createTextNode(" 🦉 mintos dabei")); sh.append(la);
    let hist = null;
    if (conv) { hist = el("input"); hist.type = "checkbox"; const lh = el("label", "rm-chk"); lh.append(hist, document.createTextNode(" 📜 Bisherigen Verlauf dieses Gesprächs mitteilen")); sh.append(lh); }
    const go = el("button", "chip primary", "Erstellen"); go.type = "button";
    go.onclick = async () => {
      const members = boxes.filter((b) => b.checked).map((b) => b.value);
      if (!members.length) return toast("Bitte mindestens eine Person wählen");
      const t = title.value.trim() || `Gruppe ${members.map((m) => rmName(m)).join(", ")}`.slice(0, 60);
      const j = await rmCall("create", { title: t, members, ai: ai.checked, ...(conv ? { conv, history: !!hist.checked } : {}) });
      if (j) { closeSheet(); await rmLoad(); rmOpen(j.room); }
    };
    sh.append(go);
  });
}
