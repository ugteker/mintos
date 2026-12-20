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
    b.onclick = () => { if (!wide.matches) closeDrawer(); dmOpen(q.id); };
    box.append(b);
  }
}
function dmBubble(m) {
  const mine = m.from === S.me.id;
  const d = el("div", `dm-msg${mine ? " mine" : ""}`);
  const t = el("div", "dm-text"); t.textContent = m.text; d.append(t);
  d.append(el("small", "", new Date(m.ts).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })));
  d.dataset.ts = m.ts;
  return d;
}
function dmRenderMsgs() {
  const box = $("#dm-list");
  if (!box) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  box.innerHTML = "";
  let day = "";
  for (const m of DM.msgs) {
    const dd = new Date(m.ts).toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "short" });
    if (dd !== day) { day = dd; box.append(el("div", "dm-day", esc(dd))); }
    box.append(dmBubble(m));
  }
  const lastMine = [...DM.msgs].reverse().find((m) => m.from === S.me.id);
  if (lastMine && DM.readByOther >= lastMine.ts) box.append(el("div", "dm-seen", "Gelesen"));
  if (near || !box.dataset.init) { box.scrollTop = box.scrollHeight; box.dataset.init = "1"; }
}
async function dmOpen(pid) {
  const r = await api(`/api/dm/history?with=${encodeURIComponent(pid)}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return toast(j.error || "Fehler");
  Object.assign(DM, { with: pid, name: j.name, msgs: j.messages, readByOther: j.readByOther });
  let v = $("#dmview");
  if (!v) { v = el("div"); v.id = "dmview"; document.body.append(v); }
  v.hidden = false;
  v.innerHTML = '<div class="wz-head"><button type="button" class="wz-back" aria-label="Zurück">←</button><div class="wz-title"></div></div><div id="dm-list"></div><form id="dm-form" autocomplete="off"><textarea id="dm-input" rows="1" placeholder="Nachricht" enterkeyhint="send"></textarea><button type="submit" class="send" aria-label="Senden"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button></form>';
  v.querySelector(".wz-title").textContent = j.name;
  v.querySelector(".wz-back").onclick = dmClose;
  const inp = $("#dm-input", v);
  const grow = () => { inp.style.height = "auto"; inp.style.height = `${Math.min(inp.scrollHeight, 140)}px`; };
  inp.oninput = grow;
  inp.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && matchMedia("(pointer:fine)").matches) { e.preventDefault(); $("#dm-form").requestSubmit(); } };
  $("#dm-form", v).onsubmit = async (e) => {
    e.preventDefault();
    const text = inp.value.trim();
    if (!text) return;
    inp.value = ""; grow();
    const r2 = await post("/api/dm/send", { to: DM.with, text }).catch(() => null);
    if (!r2 || !r2.ok) { inp.value = text; toast((await r2?.json().catch(() => ({})))?.error || "Senden fehlgeschlagen"); }
  };
  dmRenderMsgs();
  dmMarkRead();
  if (matchMedia("(pointer:fine)").matches) inp.focus();
}
function dmClose() { const v = $("#dmview"); if (v) v.hidden = true; DM.with = null; dmLoad(); }
const dmOpenNow = () => DM.with && $("#dmview") && !$("#dmview").hidden && document.visibilityState === "visible";
function dmMarkRead() { if (dmOpenNow()) post("/api/dm/read", { with: DM.with }).catch(() => {}); }
document.addEventListener("visibilitychange", dmMarkRead);

function dmEvent(type, d) {
  if (type === "dmread") { if (d.with === DM.with) { DM.readByOther = d.ts; dmRenderMsgs(); } return; }
  if (type === "dmunread") return;
  if (type === "dm") {
    if (d.with === DM.with && !DM.msgs.some((x) => x.id === d.msg.id)) { DM.msgs.push(d.msg); dmRenderMsgs(); if (d.msg.from !== S.me.id) dmMarkRead(); }
    dmLoad();
  }
}
