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
    rmBar();
  } catch { /* offline */ }
  renderDrawer(); rmBadge();
}
function roomRow(q) {
  const wrap = el("div", "conv-wrap");
  const row = el("div", `conv${S.room === q.id ? " cur" : ""}`);
  const main = el("button", "conv-main");
  main.type = "button";
  const names = q.kind === "group" ? q.members ?? [] : [q.title];
  const av = names.slice(0, 3).map((n) => `<span class="rm-av sm">${rmInitial(n)}</span>`).join("") + (q.ai ? '<span class="rm-av sm ai">🦉</span>' : "");
  main.innerHTML = `<span class="conv-title">${esc(q.title)}</span><span class="conv-sub rm-subrow"><span class="rm-stack">${av}</span><span class="rm-prev">${q.last ? esc(q.last.text) : ""}</span></span>`;
  main.onclick = () => rmOpen(q.id);
  row.append(main);
  if (q.unread) row.append(el("span", "unread"));
  if (q.kind === "group") {
    const more = el("button", "conv-more", "⋯"); more.type = "button"; more.setAttribute("aria-label", "Gruppe verwalten");
    more.onclick = () => rmRowMenu(q);
    row.append(more);
  }
  wrap.append(row);
  return wrap;
}
function rmRenderList() {
  let box = $("#drawer-people");
  if (!box) { box = el("div"); box.id = "drawer-people"; $("#drawer-list").after(box); }
  box.innerHTML = "";
  const head = el("div", "dp-head", "Personen");
  const plus = el("button", "dp-plus", "＋ Gruppe"); plus.type = "button"; plus.onclick = () => rmNewGroup();
  head.append(plus); box.append(head);
  for (const q of R.items) {
    if (q.kind !== "dm" || q.last) continue;
    const b = el("button", "dp-item", `<span class="dp-av">${rmInitial(q.title)}</span><span class="dp-t"><b>${esc(q.title)}</b><small>Nachricht schreiben</small></span>`);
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
const rmInitial = (n) => esc((n || "?").slice(0, 1).toUpperCase());
function rmBar() {
  const box = $("#rm-buddies"), sub = $("#rm-sub");
  if (!box) return;
  const i = S.room ? R.info : null;
  const show = !!S.me?.full && R.people.length > 0 && (!S.room || !!i);
  box.hidden = !show;
  box.innerHTML = "";
  if (sub) {
    sub.hidden = !i;
    sub.textContent = i ? i.members.map((m) => (m.id === S.me.id ? "Du" : m.name)).concat(i.ai ? ["mintos"] : []).join(", ") : "";
  }
  if (!show) return;
  if (i) {
    const all = [...i.members.map((m) => ({ n: m.id === S.me.id ? S.me.name : m.name, me: m.id === S.me.id })), ...(i.ai ? [{ n: "🦉", ai: true }] : [])];
    for (const m of all.slice(0, 3)) box.append(el("span", `rm-av${m.me ? " me" : ""}${m.ai ? " ai" : ""}`, m.ai ? "🦉" : rmInitial(m.n)));
    if (all.length > 3) box.append(el("span", "rm-av more", `+${all.length - 3}`));
    box.onclick = rmInfo;
  } else {
    box.append(el("span", "rm-av me", rmInitial(S.me?.name)), el("span", "rm-av ai", "🦉"), el("span", "rm-av plus", "＋"));
    box.onclick = rmPlus;
  }
  box.title = "Teilnehmer / Einladen";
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
  if (S.room) {
    S.room = null; R.id = null; R.info = null;
    const box = $("#dm-list"); if (box) box.hidden = true;
    list.hidden = false;
    input.placeholder = "Schreib mir etwas";
    $(".hint").hidden = false;
    $("#model-line").hidden = false;
    renderDrawer();
  }
  rmBar();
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
  if (type === "rminvite") return rmInviteBanner(d);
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
    if (i.ai) sh.append(item("🦉", "mintos", i.ai.fresh ? "KI · kennt nur Nachrichten ab Beitritt" : "KI · kennt den ganzen Verlauf", null));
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

function rmInviteBanner(d) {
  document.querySelector(".rm-invite")?.remove();
  const b = el("button", "rm-invite", `✉️ <b>${esc(d.by)}</b> hat dich zu „${esc(d.title)}“ hinzugefügt<small>Tippen zum Öffnen</small>`);
  b.type = "button";
  b.onclick = () => { b.remove(); rmOpen(d.room); };
  document.body.append(b);
  setTimeout(() => b.remove(), 15000);
  rmLoad();
}

// Einladen: Plus-Knopf und @Name
const rmFirst = (n) => String(n).split(/\s+/)[0];
function rmCandidates() {
  const inRoom = new Set(S.room ? (R.info?.members ?? []).map((m) => m.id) : [S.me.id]);
  return R.people.filter((q) => !inRoom.has(q.id));
}
async function rmInvite(people, h, plain) {
  let room = S.room ? R.id : null;
  for (const q of people) {
    if (!room) {
      const j = await rmCall("share", { conv: S.cur, person: q.id, history: h, title: S.cur ? (document.querySelector("#title-text")?.textContent || "KI-Gespräch") : "KI-Gespräch" });
      if (!j) return false;
      room = j.room;
      if (j.existing) { const k = await rmCall("add", { room, person: q.id, history: h }); if (!k) return false; }
    } else {
      const j = await rmCall("add", { room, person: q.id, history: h });
      if (!j) return false;
      room = j.room;
    }
  }
  await rmLoad();
  if (S.room === room) await rmRefreshInfo(); else await rmOpen(room);
  if (!plain) toast("Eingeladen");
  return true;
}
function rmPlus() {
  const free = rmCandidates();
  openSheet((sh) => {
    sh.append(el("h3", "", "Zu diesem Gespräch einladen"));
    if (!S.room) sh.append(item("🙂", `${S.me.name} (du)`, null, null), item("🦉", "mintos", "KI", null));
    if (!free.length && !(S.room && !R.info?.ai)) sh.append(el("p", "sheet-sub", "Alle sind schon dabei."));
    for (const q of free) {
      sh.append(item("👤", q.name, S.room ? null : "Das Gespräch wird gemeinsam", () => rmHistoryChoice(`${q.name} einladen`, "Soll die Person den bisherigen Verlauf sehen?", (h) => rmInvite([q], h))));
    }
    if (S.room && !R.info?.ai) sh.append(item("🦉", "mintos", "Ruf ihn im Chat mit @mintos", () => rmHistoryChoice("mintos hinzufügen", "Soll mintos den bisherigen Verlauf kennen?", (h) => rmCall("ai", { room: R.id, on: true, history: h }))));
  });
}
// @Name im Text: nicht anwesende Personen werden beim Senden eingeladen
function rmInviteTargets(text) {
  const free = rmCandidates();
  const out = [];
  for (const m of text.matchAll(/(^|\s)@([^\s@.,;:!?]+)/g)) {
    const q = free.find((x) => rmFirst(x.name).toLowerCase() === m[2].toLowerCase());
    if (q && !out.includes(q)) out.push(q);
  }
  return out;
}
function rmInviteThen(targets, text, restore, done) {
  openSheet((sh) => {
    const names = targets.map((q) => q.name).join(", ");
    sh.append(el("h3", "", `${esc(names)} einladen?`), el("p", "sheet-sub", "Soll der bisherige Verlauf sichtbar sein?"),
      item("📜", "Mit Verlauf", "Sieht auch alles, was bereits geschrieben wurde", async () => { closeSheet(); if (await rmInvite(targets, true, true)) done(); else restore(); }),
      item("🆕", "Ohne Verlauf", "Sieht nur neue Nachrichten", async () => { closeSheet(); if (await rmInvite(targets, false, true)) done(); else restore(); }),
      item("✖️", "Abbrechen", "Nachricht bleibt im Eingabefeld", () => { closeSheet(); restore(); }));
  });
}
// Auswahl beim Tippen von @
function rmMention() {
  let box = $("#mention");
  if (!box) { box = el("div"); box.id = "mention"; $("#composer").before(box); }
  const m = input.value.slice(0, input.selectionStart ?? input.value.length).match(/(^|\s)@([^\s@]*)$/);
  box.innerHTML = "";
  if (!m || !S.me?.full) { box.hidden = true; return; }
  const q = m[2].toLowerCase();
  const inRoom = new Set(S.room ? (R.info?.members ?? []).map((x) => x.id) : []);
  const opts = [];
  if (S.room && R.info?.ai) opts.push({ name: "mintos", sub: "KI rufen" });
  for (const p of R.people) opts.push({ name: rmFirst(p.name), sub: inRoom.has(p.id) ? "im Gespräch" : "einladen" });
  const hit = opts.filter((o) => o.name.toLowerCase().startsWith(q));
  if (!hit.length) { box.hidden = true; return; }
  for (const o of hit) {
    const b = el("button", "", `<b>@${esc(o.name)}</b><small>${esc(o.sub)}</small>`); b.type = "button";
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => {
      const pos = input.selectionStart, before = input.value.slice(0, pos).replace(/@[^\s@]*$/, `@${o.name} `);
      input.value = before + input.value.slice(pos); input.setSelectionRange(before.length, before.length); input.focus(); autosize(); box.hidden = true;
    };
    box.append(b);
  }
  box.hidden = false;
}
input.addEventListener("input", rmMention);
input.addEventListener("blur", () => setTimeout(() => { const b = $("#mention"); if (b) b.hidden = true; }, 150));

function rmRowMenu(q) {
  openSheet((sh) => {
    sh.append(el("h3", "", esc(q.title)));
    sh.append(item("🚪", "Verlassen", "Das Gespräch verschwindet aus deiner Liste, die anderen behalten es", () => {
      if (!confirm(`„${q.title}“ verlassen?`)) return;
      closeSheet(); rmCall("leave", { room: q.id });
    }));
    if (q.creator) sh.append(item("🗑️", "Für alle löschen", "Entfernt Verlauf und Dateien bei allen Teilnehmern", () => {
      if (!confirm(`„${q.title}“ für alle löschen?`)) return;
      closeSheet(); rmCall("delete", { room: q.id });
    }));
  });
}
