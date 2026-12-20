"use strict";
// Direktnachrichten zwischen Personen (Text, ohne KI).
const DM = { people: [], with: null, name: "", msgs: [], readByOther: 0, total: 0 };

function dmBadge() {
  DM.total = DM.people.reduce((n, x) => n + x.unread, 0);
  $("#btn-drawer")?.classList.toggle("has-dm", DM.total > 0);
}
async function dmLoad() {
  try {
    const r = await api("/api/dm/list");
    if (r.ok) DM.people = (await r.json()).people;
  } catch { /* offline */ }
  dmRenderPeople(); dmBadge();
}
function dmRenderPeople() {
  let box = $("#drawer-people");
  if (!box) { box = el("div"); box.id = "drawer-people"; $("#drawer-list").after(box); }
  box.innerHTML = "";
  if (!DM.people.length) return;
  box.append(el("div", "dp-head", "Personen"));
  for (const q of DM.people) {
    const b = el("button", "dp-item", `<span class="dp-av">${esc(q.name.slice(0, 1).toUpperCase())}</span><span class="dp-t"><b>${esc(q.name)}</b><small>${q.last ? esc((q.last.mine ? "Du: " : "") + q.last.text) : "Nachricht schreiben"}</small></span>${q.unread ? `<i class="dp-n">${q.unread}</i>` : ""}`);
    b.type = "button";
    if (S.dm === q.id) b.classList.add("cur");
    b.onclick = () => dmOpen(q.id);
    box.append(b);
  }
}
function dmBubble(m) {
  const mine = m.from === S.me.id;
  const isAi = m.from === "mintos";
  const d = el("div", `dm-msg${mine ? " mine" : ""}${isAi ? " ai" : ""}`);
  if (isAi) {
    const who = m.via === S.me.id ? "dir" : (DM.people.find((q) => q.id === m.via)?.name ?? "");
    d.append(el("div", "dm-ai-head", `🦉 mintos · für ${esc(who)}`), renderMd(m.text));
  } else if (m.text) { const t = el("div", "dm-text"); t.textContent = m.text; d.append(t); }
  for (const f of m.files ?? []) d.append(fileEl({ ...f, dm: DM.with }));
  d.append(el("small", "", new Date(m.ts).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })));
  return d;
}
function dmRenderMsgs(force) {
  const box = $("#dm-list");
  if (!box) return;
  const near = nearBottom();
  box.innerHTML = "";
  let day = "";
  for (const m of DM.msgs) {
    const dd = new Date(m.ts).toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "short" });
    if (dd !== day) { day = dd; box.append(el("div", "dm-day", esc(dd))); }
    box.append(dmBubble(m));
  }
  const lastMine = [...DM.msgs].reverse().find((m) => m.from === S.me.id);
  if (lastMine && DM.readByOther >= lastMine.ts) box.append(el("div", "dm-seen", "Gelesen"));
  if (DM.ai) box.append(dmAiCard());
  if (!DM.msgs.length) box.append(el("div", "dm-day", `Noch keine Nachrichten mit ${esc(DM.name)}`));
  if (force || near) requestAnimationFrame(() => (scroller.scrollTop = scroller.scrollHeight));
}
async function dmOpen(pid) {
  const r = await api(`/api/dm/history?with=${encodeURIComponent(pid)}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return toast(j.error || "Fehler");
  Object.assign(DM, { with: pid, name: j.name, msgs: j.messages, readByOther: j.readByOther });
  S.cur = null; S.busy = false; S.msgs = []; S.dm = pid;
  closeDrawer();
  let box = $("#dm-list");
  if (!box) { box = el("div"); box.id = "dm-list"; list.after(box); }
  box.hidden = false; list.hidden = true; $("#empty").hidden = true;
  input.placeholder = `Nachricht an ${j.name} (@mintos ruft die KI)`;
  $(".hint").hidden = true;
  $("#model-line").hidden = true;
  updateTitle(); updateSend(); dmRenderPeople(); renderDrawer();
  dmRenderMsgs(true);
  dmMarkRead();
}
function dmAiCard() {
  const a = DM.ai, c = el("div", "dm-aicard");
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
function dmLeave() {
  if (!S.dm) return;
  S.dm = null; DM.with = null;
  const box = $("#dm-list"); if (box) box.hidden = true;
  list.hidden = false;
  input.placeholder = "Schreib mir etwas";
  $(".hint").hidden = false;
  $("#model-line").hidden = false;
  dmRenderPeople();
}
async function dmSend(text, files) {
  const r = await post("/api/dm/send", { to: DM.with, text, files }).catch(() => null);
  if (!r || !r.ok) toast((await r?.json().catch(() => ({})))?.error || "Senden fehlgeschlagen");
  else { const j = await r.json(); if (!DM.msgs.some((x) => x.id === j.msg.id)) { DM.msgs.push(j.msg); dmRenderMsgs(true); } }
}
const dmOpenNow = () => S.dm && DM.with && document.visibilityState === "visible";
function dmMarkRead() { if (dmOpenNow()) post("/api/dm/read", { with: DM.with }).catch(() => {}); }
document.addEventListener("visibilitychange", dmMarkRead);

function dmEvent(type, d) {
  if (type === "dmread") { if (S.dm && d.with === DM.with) { DM.readByOther = d.ts; dmRenderMsgs(); } return; }
  if (type === "dmunread") return;
  if (type === "dmai") {
    DM.ai = d.state === "done" ? null : d;
    if (S.dm && d.with === DM.with) dmRenderMsgs(true);
    return;
  }
  if (type === "dm") {
    if (S.dm && d.with === DM.with && !DM.msgs.some((x) => x.id === d.msg.id)) { DM.msgs.push(d.msg); dmRenderMsgs(); if (d.msg.from !== S.me.id) dmMarkRead(); }
    dmLoad();
  }
}
