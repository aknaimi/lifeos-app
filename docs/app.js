/* Life OS app, version 5. Data: one Supabase table `docs` (col, id, data).
   Opens instantly from a local cache, then syncs; writes made offline wait in a queue.
   Rooms: Home, Tonight, Health, Money, Think, People, Wishlist, Admin. */
(function(){
"use strict";
const CFG = window.LIFEOS_CONFIG || {};
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const pad = n => String(n).padStart(2,"0");
const localIso = d => d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
// The day turns over at 03:00, not midnight, so a 1 AM log still counts for the night before.
const DAY_START_H = 3;
const dayNow = () => new Date(Date.now() - DAY_START_H*3600000);
const todayIso = () => localIso(dayNow());
const nowIso = () => new Date().toISOString();
function mondayIso(){ const d = dayNow(); d.setDate(d.getDate() - ((d.getDay()+6)%7)); return localIso(d); }
const fmt = d => { try{ return new Date(String(d).length === 10 ? d+"T12:00:00" : d).toLocaleDateString("en-GB",{day:"numeric",month:"short"}); }catch(e){ return ""; } };
const dayName = d => new Date(d+"T12:00:00").toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"});
const rid = () => Math.random().toString(36).slice(2,12) + Date.now().toString(36);
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const eur = n => "€" + Math.round(n).toLocaleString("en-GB");
const num = s => { const m = String(s||"").replace(/,/g,"").match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : 0; };
function ls(k, v){ try{ if (v === undefined) return JSON.parse(localStorage.getItem(k) || "null"); localStorage.setItem(k, JSON.stringify(v)); }catch(e){ return null; } }

/* ---------- Store ---------- */
let sb = null, store = ls("lifeos-cache") || {}, queue = ls("lifeos-queue") || [];
const all = col => Object.entries(store[col] || {}).map(([id, d]) => Object.assign({id}, d));
const get = (col, id) => (store[col] || {})[id] || null;
function persist(){ ls("lifeos-cache", store); ls("lifeos-queue", queue); }
function setSync(t){ const el = $("sync"); el.hidden = !t; el.textContent = t || ""; }
function localWrite(op, col, id, data){
  store[col] = store[col] || {};
  if (op === "del") delete store[col][id]; else store[col][id] = data;
  persist(); render();
}
async function flush(){
  if (!sb || !queue.length) { if (sb) setSync(""); return; }
  setSync("Syncing " + queue.length);
  while (queue.length){
    const w = queue[0];
    try{
      const r = w.op === "del"
        ? await sb.from("docs").delete().eq("col", w.col).eq("id", w.id)
        : await sb.from("docs").upsert({col:w.col, id:w.id, data:w.data});
      if (r.error) throw r.error;
      queue.shift(); persist();
    }catch(e){ setSync("Offline · " + queue.length + " waiting"); return; }
  }
  setSync(""); if (route === "think") render();
}
function write(op, col, id, data){ localWrite(op, col, id, data); queue.push({op, col, id, data}); persist(); flush(); }
const set = (col, id, data) => write("set", col, id, data);
const update = (col, id, patch) => write("set", col, id, Object.assign({}, get(col, id) || {}, patch));
const del = (col, id) => write("del", col, id);
const add = (col, data) => { const id = rid(); set(col, id, data); return id; };

async function pull(){
  if (!sb) return;
  const rows = [];
  for (let from = 0; ; from += 1000){
    const r = await sb.from("docs").select("col,id,data").range(from, from + 999);
    if (r.error) { setSync("Couldn't reach your data"); return; }
    rows.push(...r.data); if (r.data.length < 1000) break;
  }
  const next = {};
  rows.forEach(r => { (next[r.col] = next[r.col] || {})[r.id] = r.data; });
  queue.forEach(w => { next[w.col] = next[w.col] || {}; if (w.op === "del") delete next[w.col][w.id]; else next[w.col][w.id] = w.data; });
  store = next; persist(); render();
}
function live(){
  sb.channel("docs").on("postgres_changes", {event:"*", schema:"public", table:"docs"}, p => {
    const r = p.new && p.new.col ? p.new : p.old;
    if (!r || !r.col) return;
    store[r.col] = store[r.col] || {};
    if (p.eventType === "DELETE") delete store[r.col][r.id]; else store[r.col][r.id] = p.new.data;
    persist(); render();
  }).subscribe();
}

/* ---------- Router ---------- */
const VIEWS = ["home","gravity","tonight","body","money","think","people","wish","admin","wins","pie"];
const TAB_OF = {tonight:"home", gravity:"home", wish:"people", wins:"home", pie:"home"};
let route = "home";
function show(){
  let k = (location.hash || "#home").slice(1); if (k === "gifts") k = "people";
  route = VIEWS.includes(k) ? k : "home";
  const authed = !!(sb ? (session || offlineOk) : true);
  $("v-login").hidden = authed;
  $("tabs").hidden = !authed;
  VIEWS.forEach(v => { $("v-" + v).hidden = !authed || v !== route; });
  const tab = TAB_OF[route] || route;
  document.querySelectorAll(".tabs a").forEach(a => a.classList.toggle("on", a.dataset.tab === tab));
  window.scrollTo(0,0); render(); if (typeof track === "function") track("view", route);
}
window.addEventListener("hashchange", show);
// Usage counts, so the 6 Dec review can cut what never gets touched (one doc per day, no content stored)
let usePend = {}, useT = null;
function track(kind, name){ if (!name) return; const k = kind + ":" + name; usePend[k] = (usePend[k] || 0) + 1; clearTimeout(useT); useT = setTimeout(() => { const d = todayIso(), cur = Object.assign({}, get("usage", d) || {}); Object.entries(usePend).forEach(([k2,n]) => { cur[k2] = (cur[k2] || 0) + n; }); usePend = {}; set("usage", d, cur); }, 4000); }
document.addEventListener("click", e => { const el = e.target.closest("button, a, [data-theme], .tile3, .quest"); if (!el) return;
  const ds = Object.keys(el.dataset || {})[0]; track("tap", route + "." + (ds || el.id || (el.className || "").toString().split(" ")[0] || el.tagName.toLowerCase())); }, true);
function toast(el, html, undo){
  el.innerHTML = html + (undo ? ' <button type="button">Undo</button>' : "");
  if (undo) el.querySelector("button").onclick = () => { undo(); el.textContent = "Undone."; };
}
function pop(xp, el){
  const fx = $("fx"); if (!fx) return; const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : {left:innerWidth/2, top:innerHeight/2, width:0};
  const b = document.createElement("span"); b.className = "plus"; b.textContent = typeof xp === "number" ? "+" + xp : xp; b.style.left = (r.left + r.width/2) + "px"; b.style.top = (r.top) + "px"; fx.appendChild(b); setTimeout(() => b.remove(), 1100);
  if (el && el.classList){ el.classList.remove("popped"); void el.offsetWidth; el.classList.add("popped"); }
  if (navigator.vibrate) try{ navigator.vibrate(12); }catch(e){}
}
function logWin(w, toastEl, el){
  const id = add("wins", {key:w.key, label:w.label, xp:w.xp, date:todayIso(), at:nowIso(), synced:false});
  pop(w.xp, el);
  if (toastEl) toast(toastEl, "Logged: " + esc(w.label) + " +" + w.xp, () => del("wins", id));
  return id;
}
// One win per action, keyed by id, so a tap never scores twice and untapping takes it back (29 Nov 2026: XP on everything).
function xpTick(id, on, w, el){ const cur = get("wins", id);
  if (on){ if (!cur){ set("wins", id, {key:w.key, label:w.label, xp:w.xp, date:todayIso(), at:nowIso(), synced:false}); pop(w.xp, el); } }
  else if (cur && !cur.synced) del("wins", id); }
function capture(text, toastEl){
  text = String(text || "").trim(); if (!text) return false;
  const tid = add("thoughts", {t:text, at:nowIso(), date:todayIso(), thread:"", src:"app"});
  if (all("wins").filter(w => w.key === "note" && w.date === todayIso()).length < 5) xpTick("note-" + tid, true, {key:"note", label:"Note captured", xp:2}, null);
  justSaved = tid; setTimeout(() => { justSaved = null; }, 4000);
  toastEl.textContent = (new Date().getHours() >= 21 ? "Kept. Past 21:00: phone off, alarm clock on?" : "");
  return true;
}


/* ---------- Gravity (20 Dec 2026, his pick from the world prototypes) ----------
   The 20:00 door: loops fall towards you as their day comes. Three cards at a time:
   Land it (+10, same win ids as the To do room), Next week (moves the due date), Let go (parks it, no XP).
   Birthdays in the next 7 days fall in too. Capture goes to Think, sorted on Wednesday. After 21:00: done. */
let gvRaf = 0, gvOpen = null, gvSession = {land:0, push:0, go:0, cap:0};
const gvWeek = () => get("gravity", mondayIso()) || {};
function gvLoops(){
  const out = [], hide = new Set(gvWeek().hide || []);
  all("admin").filter(s => s.state !== "done" && s.state !== "park").forEach(s => { const d = adminDue(s); const n = d ? daysTo(d) : null;
    const mine = s.state !== "wait"; out.push({k:"a:" + s.id, kind:mine ? "todo" : "wait", id:s.id, t:s.t, g:s.g || "Other", in:n, late:mine && n != null && n < 0, soon:mine && n != null && n >= 0 && n < 7}); });
  const yr = todayIso().slice(0,4);
  people().filter(p => p.days <= 7).forEach(p => { const k = "b:" + slug(p.name) + "-" + yr; if (hide.has(k) || get("wins", "bday-" + slug(p.name) + "-" + yr)) return;
    out.push({k, kind:"bday", t:p.name + "'s birthday", g:"People", in:p.days, late:false, soon:true}); });
  const boss = (home().boss || {}).name; if (boss) out.push({k:"boss", kind:"boss", t:"Boss: " + boss, g:"People", in:null, late:false, soon:false});
  return out.filter(l => !hide.has(l.k));
}
const gvWhen = l => l.in == null ? "" : l.in < 0 ? (-l.in === 1 ? "1 day late" : -l.in + " days late") : l.in === 0 ? "today" : l.in === 1 ? "tomorrow" : "in " + l.in + " days";
const GV_EM = {Money:"💰", "Tax and paperwork":"📜", Chores:"🧺", Security:"🔐", Trips:"🧭", Phone:"📱", Other:"📌", People:"❤️"};
function renderGravity(){
  const L = gvLoops(), week = L.filter(l => l.late || l.soon).sort((a,b) => a.in - b.in), late = new Date().getHours() >= 21;
  $("gv-date").textContent = new Date().toLocaleDateString("en-GB", {weekday:"long", day:"numeric", month:"short"});
  $("gv-h").textContent = week.length ? week.length + (week.length === 1 ? " thing" : " things") + " falling in this week" : "Nothing falling in this week";
  $("gv-xp").textContent = xpNow() + " XP";
  const cards = week.slice(0, 3);
  $("gv-cards").innerHTML = (cards.length ? '<div class="gv-lab"><span>Three at a time</span><span>' + week.length + ' left</span></div>' : '<div class="gv-lab"><span>All landed for this week</span><span></span></div><a class="gv-next" href="#tonight">Now Tonight ›</a>') +
    cards.map(l => '<div class="gv-card' + (gvOpen === l.k ? " open" : "") + '" data-gk="' + esc(l.k) + '"><div class="t">' + (GV_EM[l.g] || "📌") + " " + esc(l.t) + '</div><div class="d ' + (l.late ? "late" : "soon") + '">' + esc(gvWhen(l)) + ' · ' + esc(l.g) + '</div>' +
      '<div class="gv-btns"><button type="button" class="go" data-gdo="land">' + (l.kind === "bday" ? "Sent wishes · +5" : "Land it · +10") + '</button>' + (l.kind === "todo" ? '<button type="button" data-gdo="push">Next week</button>' : "") + '<button type="button" data-gdo="go">Let go</button></div></div>').join("");
  const dn = $("gv-done"); dn.hidden = !late;
  if (late){ const S = gvSession, td = get("tonight", todayIso()) || {};
    dn.innerHTML = '<svg viewBox="0 0 120 120" width="104"><circle cx="60" cy="60" r="42" fill="#1c4a3a" opacity=".5"/><circle cx="60" cy="60" r="18" fill="#2f6b55"/></svg><div class="gv-dh">Done for today.</div><div class="small">' +
      [S.land && S.land + " landed", S.push && S.push + " pushed", S.go && S.go + " let go", S.cap && S.cap + " captured"].filter(Boolean).join(" · ") + (S.land || S.push || S.go || S.cap ? ". " : "") + 'Whatever is still out there can wait. That\'s fine.</div>' +
      (td.done ? "" : '<a class="gv-next" href="#tonight">Tonight first ›</a>') + '<div class="gv-off">📵 Phone off. See you at 8.</div><button type="button" class="gv-peek" id="gv-peek">Look anyway</button>';
    $("gv-peek").onclick = () => { dn.hidden = true; }; }
  cancelAnimationFrame(gvRaf); gvSky(L);
}
function gvSky(L){
  const svg = $("gv-sky"), W = svg.clientWidth || innerWidth, H = svg.clientHeight || innerHeight * .5;
  svg.setAttribute("viewBox", "0 0 " + W + " " + H);
  const cx = W/2, cy = H*.55, R = Math.min(W/2 - 16, H*.46), ang = L.map((l,j) => (j * 2.39996) % 6.283);
  const rad = (l, j) => { const d = l.in == null ? 99 : l.in; return l.late ? R*(.2 + (j%3)*.04) : d <= 7 ? R*(.32 + d/7*.24) : d <= 60 ? R*(.6 + (d-7)/53*.26) : R*(.9 + (j%5)*.02); };
  const base = '<defs><radialGradient id="gvc"><stop offset="0" stop-color="#f2fff8"/><stop offset=".3" stop-color="#8fffc6"/><stop offset=".7" stop-color="#2bd47f33"/><stop offset="1" stop-color="#2bd47f00"/></radialGradient></defs>' +
    '<circle cx="' + cx + '" cy="' + cy + '" r="' + R*.3 + '" fill="url(#gvc)"/><circle cx="' + cx + '" cy="' + cy + '" r="' + R*.56 + '" fill="none" stroke="#c8ffe2" stroke-opacity=".3" stroke-dasharray="2 5"/>' +
    '<text x="' + cx + '" y="' + (cy - R*.56 - 8) + '" font-size="8" fill="#c8ffe2" opacity=".75" letter-spacing="1.6" text-anchor="middle">THIS WEEK</text><circle cx="' + cx + '" cy="' + cy + '" r="' + R*.92 + '" fill="none" stroke="#fff" stroke-opacity=".08" stroke-dasharray="1 6"/>';
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const frame = t => {
    if (route !== "gravity") return;
    let s = base;
    L.forEach((l,j) => { const r = rad(l,j), a = ang[j] + (still ? 0 : t * (l.late ? .0004 : .00004)), x = cx + Math.cos(a)*r, y = cy + Math.sin(a)*r*.78;
      const col = l.kind === "boss" ? "#ff8fb1" : l.late ? "#ff7a7a" : l.soon ? "#ffc58a" : "rgba(200,255,226,.5)";
      if (l.late) s += '<line x1="' + x + '" y1="' + y + '" x2="' + (x + (x-cx)*.22) + '" y2="' + (y + (y-cy)*.22) + '" stroke="#ff8a6b" stroke-width="2" stroke-linecap="round" opacity=".6"/>';
      s += '<circle cx="' + x + '" cy="' + y + '" r="' + (l.kind === "boss" ? 4 : l.late ? 3.6 : l.soon ? 3 : 1.7) + '" fill="' + col + '"/>'; });
    s += '<circle cx="' + cx + '" cy="' + cy + '" r="22" fill="#f2fff8"/><text x="' + cx + '" y="' + (cy-3) + '" font-size="9.5" font-weight="600" fill="#03251a" text-anchor="middle" dominant-baseline="central">YOU</text><text x="' + cx + '" y="' + (cy+8) + '" font-size="7.5" fill="#2a6b55" text-anchor="middle" dominant-baseline="central">' + esc(levelNow ? levelNow().title || "" : "") + '</text>';
    svg.innerHTML = s; if (!still) gvRaf = requestAnimationFrame(frame); };
  gvRaf = requestAnimationFrame(frame);
}
function levelNow(){ const xp = xpNow(), lv = (home().levels || []).filter(l => l.xp <= xp).sort((a,b) => b.xp - a.xp)[0]; return lv || {}; }
document.addEventListener("click", e => {
  const c = e.target.closest(".gv-card"); if (!c) return; const b = e.target.closest("[data-gdo]"), k = c.dataset.gk;
  if (!b){ gvOpen = gvOpen === k ? null : k; renderGravity(); return; }
  const L = gvLoops(), l = L.find(x => x.k === k); if (!l) return; const act = b.dataset.gdo, wk = mondayIso(), hideIt = () => { const g = gvWeek(); update("gravity", wk, {hide:(g.hide || []).concat([k])}); };
  if (l.kind === "todo"){ const s = get("admin", l.id); if (!s) return;
    if (act === "land"){ if (s.every){ const d = todayIso(), nd = addDays(d, s.every); set("wins", "admin-" + l.id + "-" + d, {key:"admin", label:"Chore · " + s.t, xp:10, date:d, at:nowIso(), synced:false}); update("admin", l.id, {due:nd, date:fmt(nd), lastDone:d}); }
      else { update("admin", l.id, {prev:s.state, state:"done", tickedByYou:true, doneAt:todayIso()}); set("wins", "admin-" + l.id, {key:"admin", label:"Admin · " + s.t, xp:10, date:todayIso(), at:nowIso(), synced:false}); }
      pop(10, b); gvSession.land++; }
    if (act === "push"){ const from = adminDue(s) && daysTo(adminDue(s)) > 0 ? adminDue(s) : todayIso(), nd = addDays(from, 7); update("admin", l.id, {due:nd, date:fmt(nd), pushed:(s.pushed || 0) + 1}); gvSession.push++; toast($("gv-toast"), "Moved to " + esc(fmt(nd)) + ".", () => update("admin", l.id, {due:s.due || "", date:s.date || "", pushed:s.pushed || 0})); }
    if (act === "go"){ update("admin", l.id, {prev:s.state, state:"park", letGo:todayIso()}); gvSession.go++; toast($("gv-toast"), "Let go: " + esc(s.t) + ". It's in To do, parked.", () => update("admin", l.id, {state:s.state, letGo:""})); }
  } else {
    if (act === "land" && l.kind === "bday"){ xpTick("bday-" + k.slice(2), true, {key:"family", label:"Birthday wishes · " + l.t.replace(/'s birthday$/, ""), xp:5}, b); gvSession.land++; }
    if (act === "go" || act === "land") hideIt(); if (act === "go") gvSession.go++;
  }
  gvOpen = null; c.classList.add("gone"); setTimeout(render, 380);
});
$("gv-capbtn").addEventListener("click", () => { const f = $("gv-cap"); f.hidden = !f.hidden; if (!f.hidden) $("gv-capt").focus(); });
$("gv-cap").addEventListener("submit", e => { e.preventDefault(); if (capture($("gv-capt").value, $("gv-toast"))){ $("gv-capt").value = ""; gvSession.cap++; toast($("gv-toast"), "Kept. It waits for Wednesday."); } });
$("gv-end").addEventListener("click", () => { const dn = $("gv-done"), S = gvSession;
  dn.innerHTML = '<div class="gv-dh">Done for today.</div><div class="small">' + [S.land && S.land + " landed", S.push && S.push + " pushed", S.go && S.go + " let go", S.cap && S.cap + " captured"].filter(Boolean).join(" · ") + ' The rest can wait.</div><a class="gv-next" href="#tonight">Tonight ›</a><div class="gv-off">📵 Phone off at 21:00.</div><button type="button" class="gv-peek" id="gv-peek2">Back</button>';
  dn.hidden = false; $("gv-peek2").onclick = () => { dn.hidden = true; }; });

/* ---------- Home ---------- */
const home = () => get("meta","home") || {};
function xpNow(){ const pending = all("wins").filter(w => !w.synced).reduce((a,w) => a + (Number(w.xp)||0), 0); return (Number(home().xp)||0) + pending; }
// m:{k, n} on a quest or observation: the app counts this week live, so the line never goes stale
function weekCount(k){ const isos = weekDays().map(localIso).filter(d => d <= todayIso()), W = all("wins").filter(w => isos.includes(w.date));
  if (k === "wake") return isos.filter(d => get("wake", d)).length;
  if (k === "tonight") return isos.filter(d => (get("tonight", d) || {}).done).length;
  if (k === "breath") return isos.filter(d => ((get("daily", d) || {}).breath || 0) >= 1).length;
  if (k === "gym") return W.filter(w => w.key === "gym" || w.key === "padel").length;
  if (k === "sessions") return W.filter(w => w.key === "gym" || w.key === "padel" || w.key === "run").length;
  if (k.startsWith("hab:")) return isos.filter(d => ((get("daily", d) || {}).done || []).includes(k.slice(4))).length;
  return W.filter(w => w.key === k).length; }
const liveTxt = m => m && m.k ? weekCount(m.k) + " of " + (m.n || "?") + " this week" : "";
function questsNow(){ const h = home(); let q = h.quests || null; if (h.questsNext && h.questsNext.week && mondayIso() >= h.questsNext.week) q = h.questsNext; return q; }
const MORE_WINS = [
  {key:"read",label:"Read 20 pages",xp:10},{key:"post",label:"Posted on X or LinkedIn",xp:20},{key:"nidra",label:"Yoga Nidra",xp:10},
  {key:"phonefree",label:"Phone-free morning",xp:20},{key:"offday",label:"Offline day",xp:30},
  {key:"sauna",label:"Sauna",xp:10},{key:"family",label:"Called family",xp:10},{key:"giftsent",label:"Sent a gift",xp:20},
  {key:"prep",label:"Cooked or prep day",xp:10},{key:"pen",label:"Wrote with a pen",xp:10},{key:"learn",label:"Learned something new",xp:10},
  {key:"museum",label:"Museum or gallery",xp:20},{key:"kind",label:"Was kind to myself",xp:10}];
// Activities that live on the photo tiles; their quick-log chips are hidden so they can't score twice.
const TILE_WIN = {padel:"padel", read:"read", walk:"phoneless", sauna:"sauna"}, ON_TILES = ["padel","read","phoneless","sauna"];
const MAIN8 = ["gym","padel","opener","date","phoneoff","spont","event","journal"], SKIP = ["pocket3","admin","gift"];
function winButtons(){ const m = get("meta","winButtons"); if (m && m.items) return m.items.filter(w => !ON_TILES.includes(w.key)); const t = home().xpTable || []; return MAIN8.filter(k => !ON_TILES.includes(k)).map(k => t.find(w => w.key === k)).filter(Boolean).map(w => ({key:w.key, label:w.key === "gym" ? "Gym" : w.key === "phoneoff" ? "Phone off at 9, alarm clock on ⏰" : w.label, xp:w.key === "gym" ? 20 : w.xp})); }
function moreWins(){ const mine = winButtons().map(w => w.key), t = (home().xpTable || []).filter(w => !SKIP.includes(w.key)).map(w => ({key:w.key, label:w.label, xp:w.xp})); const pool = t.concat(MORE_WINS.filter(w => !t.find(x => x.key === w.key))); return pool.filter(w => !mine.includes(w.key) && !ON_TILES.includes(w.key)); }
function saveButtons(items){ set("meta","winButtons",{items, updated:todayIso()}); }

function levelInfo(xp){
  const levels = home().levels || []; let cur = levels[0] || {n:1,title:"",xp:0}, nxt = null;
  levels.forEach((l,i) => { if (xp >= l.xp){ cur = l; nxt = levels[i+1] || null; } });
  return {levels, cur, nxt};
}
function tonightDoc(d){ return get("tonight", d || todayIso()) || {}; }
function tonightDays(){ return all("tonight").filter(t => t.done).map(t => t.id).sort(); }
function wakeUntil(){ return home().wakeUntil || ""; }

const HAB_DEF = [{id:"phone21",t:"Phone off 21:00",em:"📵"},{id:"stop18",t:"Stop at 18:00",em:"🛑"},{id:"read20",t:"Read 20 pages",em:"📖"},{id:"nophone",t:"Phone-free hour",em:"🌅"}];
const habits = () => { const m = get("meta","habits"); return m && Array.isArray(m.items) ? m.items : HAB_DEF; };
let habEdit = null;
function renderHome(){
  renderFront();
  { const L = gvLoops(), wk = L.filter(l => l.late || l.soon).length, lt = L.filter(l => l.late).length; $("home-gravity").innerHTML = '<div class="lab"><span>🌌 Gravity</span><span>open at 20:00</span></div><div class="focus-s">' + (wk ? wk + (wk === 1 ? " thing" : " things") + " falling in this week" : "Nothing falling in this week") + '</div><div class="small">' + (lt ? lt + " late · " : "") + 'land it, push it, or let it go</div>'; }
  const h = home(), xp = xpNow(), {levels, cur, nxt} = levelInfo(xp), top = levels[levels.length-1] || {xp:1000};
  $("home-date").textContent = dayNow().toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"short"});
  $("home-xp").textContent = Math.round(xp);
  const pct = nxt ? Math.max(0, Math.min(100, Math.round((xp - cur.xp)/(nxt.xp - cur.xp)*100))) : 100;
  $("home-ring").style.setProperty("--p", pct + "%");
  $("home-lvl").innerHTML = levels.length ? esc(cur.title) + (nxt ? "<br>" + (nxt.xp - xp) + " to " + esc(nxt.title) : "<br>top level") : "Your score arrives with the first sync.";
  const end = new Date((h.seasonEnd || "2026-12-31") + "T23:59:59"), days = Math.max(0, Math.ceil((end - new Date())/86400000));
  $("home-tonext").innerHTML = nxt ? esc(nxt.title) + "<small>at " + nxt.xp + " XP</small>" : "Top level";
  const mon = mondayIso(), wk = all("wins").filter(w => String(w.date) >= mon).reduce((a,w) => a + (Number(w.xp)||0), 0) + (Number(h.weekSynced)||0);
  const goal = Math.max(Math.ceil(Math.max(0, top.xp - xp) / Math.max(1, Math.ceil(days/7))), Number(h.weekTarget)||0);
  $("home-pace").innerHTML = wk + " / " + goal + "<small>" + (wk >= goal ? "Target hit" : (goal - wk) + " to go") + "</small>";
  $("home-record").innerHTML = (h.bestWeek || 0) + " XP<small>" + days + " days left</small>";
  const earned = (h.badges || []).filter(x => x.earned).length;
  $("home-bonus").innerHTML = (h.boss ? '<span class="bchip"><b>Boss</b> ' + esc(h.boss.name) + (h.boss.status === "won" ? " ✓" : "") + '</span>' : "") + '<span class="bchip"><b>' + earned + '</b> badges</span>';

  renderWrapBanner();

  // Question of the week on Home
  const wq = weekQ(); $("home-wq").hidden = !wq; if (wq) $("home-wq").innerHTML = '<div class="lab"><span>This week\'s question</span><a href="#think">All takes ›</a></div>' + qBlock(wq, true);
  // Out there: the event he's going to, else the best pick
  const ev = evLive(), ego = ev.find(x => x.going) || ev.find(x => x.best) || ev[0];
  $("home-events").hidden = !ego; if (ego) $("home-events").innerHTML = '<span class="small">' + (ego.going ? "🎯 You're going" : "🎯 Out there this week") + '</span><b>' + esc(ego.t) + '</b><span class="small">' + esc(evDay(ego.start)) + (ev.length > 1 ? " · " + ev.length + " picks ›" : " ›") + '</span>';
  // Daily habits
  const hb = habits(), hd = (get("daily", todayIso()) || {}).done || [], wkIsos = weekDays().map(localIso).filter(d => d <= todayIso());
  const bdone = ((get("daily", todayIso()) || {}).breath || 0) >= 1, bw0 = brWeek();
  $("home-daily").innerHTML = '<button class="breathebig' + (bdone ? " done" : "") + '" id="home-breathe"><span class="bi">🫁</span><span><b>' + (bdone ? "Breathed today ✓" : "Breathe") + '</b><small>' + (bdone ? "Again any time" : mmss(bw0.target) + " · right after the alarm") + '</small></span><span class="bgo">' + (bdone ? "" : "Start ›") + '</span></button>' +
    '<div class="lab"><span>Daily · ' + hb.filter(x => hd.includes(x.id)).length + ' of ' + hb.length + ' today</span><button class="link" id="home-editHabs">Edit</button></div><div class="habs">' +
    hb.map(x => { const on = hd.includes(x.id), n = wkIsos.filter(d => ((get("daily", d) || {}).done || []).includes(x.id)).length;
      return '<button class="hab' + (on ? " on" : "") + '" data-hab="' + esc(x.id) + '" aria-pressed="' + on + '"><span class="hc">' + esc(x.em || "•") + '</span><span class="hn">' + esc(x.t) + '</span><span class="hw">' + n + ' of ' + wkIsos.length + '</span></button>'; }).join("") + '</div>';
  renderOfftime();
  // Quests (only this week's; stale ones hide until Saturday)
  const q = questsNow(), qd = get("quests", mon) || {}, qdone = qd.done || [];
  const fresh = q && q.week && q.week >= localIso(new Date(new Date(mon+"T12:00:00").getTime() - 6*86400000));
  if (q && q.items && q.items.length && fresh){
    $("home-questLab").innerHTML = "<span>This week's quests · " + qdone.length + " of " + q.items.length + "</span><span>+" + (q.bonus || 50) + " if all</span>";
    $("home-quests").innerHTML = q.items.map((it,i) => '<button class="quest' + (qdone.includes(i) ? " done" : "") + '" data-q="' + i + '"><span class="c">' + (qdone.includes(i) ? "✓" : "") + '</span><span class="qt">' + esc(it.t) + (it.m ? '<small class="qlive">' + liveTxt(it.m) + '</small>' : "") + '</span></button>').join("")
      + (qdone.length === q.items.length && !qd.claimed ? '<button class="btn solid" id="home-claim" style="margin-top:10px">Claim the +' + (q.bonus || 50) + ' bonus</button>' : qd.claimed ? '<div class="small" style="margin-top:8px">Bonus claimed.</div>' : "");
  } else { $("home-questLab").textContent = "This week's quests"; $("home-quests").innerHTML = '<div class="empty">New quests arrive with Saturday\'s /life.</div>'; }

  // Tiles
  const b = get("meta","body") || {}, isos = weekDays().map(localIso);
  const gymN = all("wins").filter(w => (w.key === "gym" || w.key === "padel" || w.key === "run") && isos.includes(w.date)).length;
  const m = get("meta","money") || {}, subs = subsTotal(m);
  const nb = people()[0];
  let fourth;
  if (todayIso() <= wakeUntil()){
    const wd = isos.map(d => get("wake", d)), today = get("wake", todayIso());
    const hgt = t => { if (!t) return 0; const [H,M] = t.split(":").map(Number), mins = H*60+M; return Math.max(12, Math.min(100, 100 - (mins - 330)/3)); };
    fourth = '<button class="tile3 wake" id="home-wake"><div class="hd"><span>Wake · goal 06:00</span></div><div class="wbars">' + wd.map((w,i) => '<span class="wb' + (w ? (w.t <= "06:15" ? " ok" : " late") : "") + (isos[i] === todayIso() ? " today" : "") + '" data-wd="' + isos[i] + '"><i style="height:' + (w ? hgt(w.t) : 8) + '%"></i><em>' + "MTWTFSS"[i] + '</em></span>').join("") + '</div><div class="small">' + (today ? "Up at <b>" + esc(today.t) + "</b> today · double tap to change" : "Tap when you're up · double tap to change") + '</div></button>';
  } else {
    const steps = all("admin"), nx = steps.filter(s => s.state !== "done").sort((a,c) => (a.order||0)-(c.order||0)).find(s => s.state === "you" || s.state === "due");
    fourth = '<a class="tile3" href="#admin"><div class="hd"><span>To do</span><span>›</span></div><div><div class="n">' + esc(nx ? nx.t.split(" ").slice(0,2).join(" ") : "Clear") + '</div><div class="small">' + steps.filter(s => s.state === "done").length + ' of ' + steps.length + ' done</div></div></a>';
  }
  $("home-tiles").innerHTML =
    '<a class="tile3" href="#body"><div class="hd"><span>Health</span><span>›</span></div><div><div class="n">' + gymN + ' / ' + (b.minPerWeek || 2) + '</div><div class="small">sessions this week</div></div></a>' +
    /* 30 Nov 2026, his note: the "+3k left after tax + spend" was not really true (ballpark burn against one invoice). Show the cash you actually hold. */
    (() => { const cash = (m.pots || [])[0];
      return '<a class="tile3" href="#money"><div class="hd"><span>Money</span><span>›</span></div><div><div class="n">' + esc(cash ? String(cash.v).replace(/^~/, "") : "…") + '</div><div class="small">' + (cash ? "cash now" : "open Money") + (m.saved ? " · " + esc(m.saved) + " untouched" : "") + '</div></div></a>'; })() +
    (nb && nb.days <= 14 ? '<a class="tile3" href="#people"><div class="hd"><span>People</span><span>›</span></div><div><div class="n">' + esc(inShort(nb.days)) + '</div><div class="small">' + esc(nb.name.split(" ")[0]) + "'s birthday" + '</div></div></a>'
      : '<button class="tile3" id="home-gift"><div class="hd"><span>Gifts</span><span>+</span></div><div><div class="n">' + openGifts().length + '</div><div class="small">ideas saved · tap to add one</div></div></button>') + fourth;

  // Wins
  $("home-wins").innerHTML = winButtons().map((w,i) => '<button class="chip" data-w="' + i + '">' + esc(w.label) + '<span>+' + w.xp + '</span></button>').join("");
  $("home-more").innerHTML = moreWins().map(w => '<span class="pair"><button class="chip" data-mw="' + esc(w.key) + '">' + esc(w.label) + '<span>+' + w.xp + '</span></button><button class="chip add" data-pin="' + esc(w.key) + '" aria-label="Pin ' + esc(w.label) + '">+</button></span>').join("");

  // Offline
  const off = get("meta","offline") || {}, wkOff = get("offline", mon) || {}, offDone = wkOff.done || [];
  const offN = id => (wkOff.n || {})[id] || (offDone.includes(id) ? 1 : 0);
  const offT = r => { const c = offN(r.id), on = c > 0, bg = r.img ? "url('" + esc(r.img) + "')" : esc(r.bg || "#555");
    return '<button class="tile' + (on ? " done" : "") + '" data-off="' + esc(r.id) + '" aria-pressed="' + on + '" style="background:' + bg + ';background-size:cover;background-position:center">' + (r.img ? "" : '<span class="em">' + esc(r.em || "") + '</span>') + '<span class="ck">' + (c > 1 ? "×" + c : on ? "✓" : "") + '</span><span class="nm">' + esc(r.name) + (on ? "<small>" + (c > 1 ? c + " times" : "Once") + " this week · +" + 10*c + "</small>" : "") + '</span></button>'; };
  const rc = off.recharges || [];
  $("home-strip").innerHTML = '<div class="offbig">' + rc.map(offT).join("") + '</div>';

  $("home-badges").innerHTML = (h.badges || []).map(bd => '<div class="badge' + (bd.earned ? " on" : "") + '"><b>' + esc(bd.name) + '</b><span class="small">' + esc(bd.earned ? "Earned " + bd.earned : (bd.how || "")) + '</span>' + (!bd.earned && bd.of ? '<div class="bprog"><i style="width:' + Math.round((bd.have||0)/bd.of*100) + '%"></i></div><span class="small">' + (bd.have||0) + " of " + bd.of + "</span>" : "") + '</div>').join("");
}
document.addEventListener("click", e => {
  const w = e.target.closest("#home-wins .chip"); if (w){ const it = winButtons()[Number(w.dataset.w)]; if (it) logWin(it, $("home-winToast"), w); return; }
  const mw = e.target.closest("[data-mw]"); if (mw){ const it = moreWins().find(x => x.key === mw.dataset.mw); if (it) logWin(it, $("home-winToast"), mw); return; }
  const pn = e.target.closest("[data-pin]"); if (pn){ const it = moreWins().find(x => x.key === pn.dataset.pin); if (it){ saveButtons(winButtons().concat([Object.assign({}, it)])); $("home-winToast").textContent = "Pinned: " + it.label; } return; }
  const q = e.target.closest("#home-quests .quest");
  if (q){ const mon = mondayIso(), qd = Object.assign({}, get("quests", mon) || {}), d = (qd.done || []).slice(), i = Number(q.dataset.q), at = d.indexOf(i); if (at >= 0) d.splice(at,1); else d.push(i); qd.done = d; set("quests", mon, qd); return; }
  if (e.target.closest("#home-claim")){ const q2 = questsNow(), mon = mondayIso(); logWin({key:"quests", label:"Quest stack complete", xp:q2.bonus || 50}, $("home-questToast")); update("quests", mon, {claimed:true}); return; }
  const t = e.target.closest("#home-strip .tile");
  if (t){ const mon = mondayIso(), id = t.dataset.off, wk = Object.assign({}, get("offline", mon) || {}), d = (wk.done || []).slice(), n = Object.assign({}, wk.n || {}), wins = Object.assign({}, wk.wins || {});
    const r = ((get("meta","offline") || {}).recharges || []).find(x => x.id === id) || {name:id};
    const list = [].concat(wins[id] || []); if (!n[id] && d.includes(id)) n[id] = 1;
    const wid = logWin({key:TILE_WIN[id] || "offline", label:r.name, xp:10}, null, t); list.push(wid); n[id] = (n[id] || 0) + 1; if (!d.includes(id)) d.push(id);
    wk.done = d; wk.n = n; wins[id] = list; wk.wins = wins; set("offline", mon, wk);
    toast($("home-offToast"), esc(r.name) + (n[id] > 1 ? ", " + n[id] + " this week" : "") + ". +10.", () => { const w2 = Object.assign({}, get("offline", mon) || {}), n2 = Object.assign({}, w2.n || {}), ws2 = Object.assign({}, w2.wins || {}), l2 = [].concat(ws2[id] || []), last = l2.pop();
      if (last) del("wins", last); n2[id] = Math.max(0, (n2[id] || 1) - 1); ws2[id] = l2; w2.n = n2; w2.wins = ws2; if (!n2[id]) w2.done = (w2.done || []).filter(x => x !== id); set("offline", mon, w2); });
    return; }
  const hbb = e.target.closest("[data-hab]");
  if (hbb && hbb.dataset.hab === "breath" && !((get("daily", todayIso()) || {}).done || []).includes("breath")){ brOpen(); return; }
  if (hbb){ const d = todayIso(), cur = Object.assign({date:d}, get("daily", d) || {}), done = (cur.done || []).slice(), i = done.indexOf(hbb.dataset.hab); const hid = hbb.dataset.hab, hdef = habits().find(x => x.id === hid) || {t:hid}; if (i >= 0) done.splice(i,1); else done.push(hid); cur.done = done; set("daily", d, cur);
    const dup = hid.startsWith("read") && all("wins").some(w => w.key === "read" && w.date === d && !String(w.id||"").startsWith("hab-"));
    if (!dup) xpTick("hab-" + hid + "-" + d, i < 0, {key:"habit", label:hdef.t, xp:5}, hbb); else if (i < 0) pop("✓", hbb); return; }
  if (e.target.closest("#home-breathe")){ brOpen(); return; }
  if (e.target.closest("#home-editHabs")){ habEdit = habits().map(x => Object.assign({}, x)); habRender(); $("hsheet").hidden = false; return; }
  const sh = e.target.closest("[data-shop]"); if (sh){ const it = get("shop", sh.dataset.shop); if (!it) return; update("shop", sh.dataset.shop, {done:!it.done, doneAt:it.done ? "" : nowIso()});
    if (!it.done){ const u = ((get("meta","shopUsual") || {}).items || []).filter(t => t.toLowerCase() !== it.t.toLowerCase()); set("meta","shopUsual",{items:[it.t].concat(u).slice(0,30)}); } return; }
  const sa = e.target.closest("[data-shopadd]"); if (sa){ if (!shopHas(sa.dataset.shopadd)) add("shop", {t:sa.dataset.shopadd, done:false, at:nowIso()}); return; }
  const sd = e.target.closest("[data-shopdel]"); if (sd){ del("shop", sd.dataset.shopdel); return; }
  if (e.target.closest("#home-gift")){ $("gsheet-t").value = ""; $("gsheet").hidden = false; setTimeout(() => $("gsheet-t").focus(), 50); return; }
  const wk = e.target.closest("#home-wake");
  if (wk){ const wdb = e.target.closest("[data-wd]"), d = wdb ? wdb.dataset.wd : todayIso(), cur = get("wake", d), n = new Date();
    if (wdb && d > todayIso()) return;
    wakeDay = d; $("wsheet-q").textContent = d === todayIso() ? "What time were you up?" : "What time were you up on " + new Date(d + "T12:00:00").toLocaleDateString("en-GB",{weekday:"long"}) + "?";
    const dbl = Date.now() - wakeTap < 400; wakeTap = Date.now();
    if (!wdb && !dbl){ if (!cur){ const t2 = pad(n.getHours()) + ":" + pad(n.getMinutes()); set("wake", d, {date:d, t:t2, at:nowIso()}); wakeXp(d, t2, wk); $("home-tileToast").textContent = "Up at " + t2 + ". Logged. Double tap to change it."; }
      else $("home-tileToast").textContent = "Up at " + cur.t + " today. Double tap to change it."; return; }
    $("wsheet-t").value = cur ? cur.t : "06:00"; $("wsheet").hidden = false; return; }
  const buy = e.target.closest("[data-buy]");
  if (buy){ const g = get("giftIdeas", buy.dataset.buy); if (!g) return; const id = buy.dataset.buy, now = nowIso();
    update("giftIdeas", id, {bought:true, boughtAt:now});
    const wid = add("wins", {key:"gift", label:"Gift · " + g.who, xp:20, date:todayIso(), at:now, synced:false});
    toast($("gifts-toast"), "Done: " + esc(g.who) + ". +20 XP", () => { del("wins", wid); update("giftIdeas", id, {bought:false}); }); return; }
  const gx = e.target.closest("[data-gdel]");
  if (gx){ const id = gx.dataset.gdel, keep = get("giftIdeas", id); del("giftIdeas", id); toast($("gifts-toast"), "Deleted.", () => set("giftIdeas", id, keep)); return; }
});
$("wsheet-cancel").addEventListener("click", () => { $("wsheet").hidden = true; });
$("wsheet").addEventListener("click", e => { if (e.target.id === "wsheet") $("wsheet").hidden = true; });
$("wsheet-t").addEventListener("input", () => { const v = $("wsheet-t").value; $("wsheet-note").textContent = v && v <= "06:15" ? "On goal. Nice." : "Goal: 06:00"; });
$("wsheet-save").addEventListener("click", () => { const v = $("wsheet-t").value, d = wakeDay || todayIso(); if (!/^\d{2}:\d{2}$/.test(v)) return; set("wake", d, Object.assign({}, get("wake", d) || {}, {date:d, t:v, at:nowIso()})); wakeXp(d, v, null); $("wsheet").hidden = true; $("home-tileToast").textContent = "Up at " + v + (d === todayIso() ? "" : " on " + fmt(d)) + ". Saved."; });
$("home-ring").addEventListener("click", () => { $("home-stats").open = !$("home-stats").open; });

let wakeDay = null, offEdit = null, wakeTap = 0;
function wakeXp(d, t, el){ const ok = t <= "06:15", id = "wake-" + d, cur = get("wins", id);
  if (cur && !cur.synced) del("wins", id); if (cur && cur.synced) return;
  set("wins", id, {key:"wake", label:ok ? "Up on goal · " + t : "Up · " + t, xp:ok ? 10 : 5, date:d, at:nowIso(), synced:false}); if (el) pop(ok ? 10 : 5, el); }
$("shop-form").addEventListener("submit", e => { e.preventDefault(); $("shop-t").value.split(",").map(x => x.trim()).filter(Boolean).filter(t => !shopHas(t)).forEach(t => add("shop", {t, done:false, at:nowIso()})); $("shop-t").value = ""; $("shop-t").focus(); });
const OFF_BG = ["linear-gradient(160deg,#1f6fb2,#47b3e0)","linear-gradient(160deg,#7a3b1f,#e0955a)","linear-gradient(160deg,#36553a,#9bb874)","linear-gradient(160deg,#5e4033,#d8b48a)","linear-gradient(160deg,#1b1b2f,#8a5cf6)","linear-gradient(160deg,#6b2c4a,#e07aa0)"];
function offRender(){ $("fsheet-rows").innerHTML = offEdit.map((x,i) => '<div class="er"><input class="field" data-fi="' + i + '" data-ff="em" value="' + esc(x.em || "") + '" aria-label="Emoji" style="text-align:center"><input class="field" data-fi="' + i + '" data-ff="name" value="' + esc(x.name) + '" aria-label="Name"><button class="x" data-fdel="' + i + '" aria-label="Remove ' + esc(x.name) + '">×</button></div>').join(""); }
$("home-editOff").addEventListener("click", () => { offEdit = ((get("meta","offline") || {}).recharges || []).map(x => Object.assign({}, x)); offRender(); $("fsheet").hidden = false; });
$("fsheet-rows").addEventListener("input", e => { const i = e.target.dataset.fi; if (i != null) offEdit[i][e.target.dataset.ff] = e.target.value; });
$("fsheet-rows").addEventListener("click", e => { const d = e.target.closest("[data-fdel]"); if (d){ offEdit.splice(Number(d.dataset.fdel),1); offRender(); } });
$("fsheet-add").addEventListener("click", () => { offEdit.push({id:"r" + rid().slice(0,6), name:"New one", em:"⭐", bg:OFF_BG[offEdit.length % OFF_BG.length]}); offRender(); const f = $("fsheet-rows").querySelectorAll("[data-ff=name]"); f[f.length-1].select(); });
$("fsheet-done").addEventListener("click", () => { if (offEdit){ const keep = offEdit.filter(x => String(x.name).trim()).map(x => Object.assign({}, x, {name:String(x.name).trim(), em:String(x.em || "").trim()})); update("meta","offline",{recharges:keep, updated:todayIso()}); } offEdit = null; $("fsheet").hidden = true; });
$("gsheet-cancel").addEventListener("click", () => { $("gsheet").hidden = true; });
$("gsheet").addEventListener("click", e => { if (e.target.id === "gsheet") $("gsheet").hidden = true; });
$("gsheet-form").addEventListener("submit", e => { e.preventDefault();
  const raw = $("gsheet-t").value.trim(), m = raw.match(/^(.+?)\s+for\s+([^,]+)$/i), t = m ? m[1].trim() : raw, who = m ? m[2].trim() : "";
  if (!t){ $("gsheet-note").textContent = "Type the idea, then 'for' and who."; return; }
  const id = add("giftIdeas", {who, t, at:nowIso(), given:false}); $("gsheet").hidden = true;
  toast($("home-tileToast"), "Saved" + (who ? " for " + esc(who) : "") + ".", () => del("giftIdeas", id)); });
/* ---------- Breathe (27 Nov 2026, his ask: "build it into Life OS", morning priming) ---------- */
const BR_PAT = {box:{n:"Box", d:"4 in · 4 hold · 4 out · 4 hold", ph:[["Breathe in",4,1],["Hold",4,1],["Breathe out",4,0],["Hold",4,0]]},
  calm:{n:"Calm", d:"5.5 in · 5.5 out", ph:[["Breathe in",5.5,1],["Breathe out",5.5,0]]},
  sleep:{n:"4-7-8", d:"4 in · 7 hold · 8 out", ph:[["Breathe in",4,1],["Hold",7,1],["Breathe out",8,0]]}};
let brT = null, brTick = null, brLock = null, brEnd = 0, brStart = 0, brAC = null;
const brCfg = () => Object.assign({p:"box", m:"wk", snd:true}, ls("lifeos-breath") || {});
// Weekly step-up (27 Nov 2026, his rule): 3 min from Mon 30 Nov; a week with 5 of 7 mornings at target adds 10%; short of that it holds and Saturday asks why
const BR_START = "2026-11-30", BR_BASE = 3;
function brWeek(){ const mon = localIso(weekDays()[0]); let t = BR_BASE, w = new Date(BR_START + "T12:00:00"), last = null;
  const daysAt = (m0, tgt) => [...Array(7)].filter((_,i) => { const d = new Date(m0); d.setDate(m0.getDate()+i); return ((get("daily", localIso(d)) || {}).breath || 0) >= tgt - 0.05; }).length;
  while (localIso(w) < mon){ const n = daysAt(w, t); last = {target:t, days:n, passed:n >= 5}; if (n >= 5) t = Math.round(t*1.1*10)/10; w.setDate(w.getDate()+7); }
  const started = mon >= BR_START, n = started ? daysAt(new Date(mon + "T12:00:00"), t) : 0;
  return {target:t, days:n, last, started}; }
const mmss = m => { const sec = Math.round(m*60); return Math.floor(sec/60) + ":" + String(sec%60).padStart(2,"0"); };
function brTone(kind, sec){ if (!brAC || !brCfg().snd) return; const t0 = brAC.currentTime;
  const tone = (f0, f1, start, dur, vol, type) => { const o = brAC.createOscillator(), g = brAC.createGain(); o.type = type || "sine"; o.frequency.setValueAtTime(f0, start); o.frequency.linearRampToValueAtTime(f1, start + dur);
    g.gain.setValueAtTime(0.0001, start); g.gain.exponentialRampToValueAtTime(vol, start + Math.min(0.6, dur/3)); g.gain.setValueAtTime(vol, start + dur*0.75); g.gain.exponentialRampToValueAtTime(0.0001, start + dur); o.connect(g); g.connect(brAC.destination); o.start(start); o.stop(start + dur + 0.05); };
  if (kind === "in") tone(196, 294, t0, sec, 0.10);
  else if (kind === "out") tone(294, 196, t0, sec, 0.10);
  else if (kind === "hold") tone(440, 440, t0, 0.35, 0.03);
  else if (kind === "end"){ tone(523, 523, t0, 2.2, 0.12); tone(784, 784, t0 + 0.25, 2.2, 0.08); } }
function brPick(){ const c = brCfg(), bw = brWeek();
  $("br-week").innerHTML = bw.started ? "This week: <b>" + mmss(bw.target) + "</b> a morning · " + bw.days + " of 5 mornings" + (bw.last ? (bw.last.passed ? " · up 10% from last week" : " · holding, last week was " + bw.last.days + " of 5") : "") : "Starts Mon 30 Nov at 3 minutes a morning. 5 mornings in a week, and it goes up 10%.";
  $("br-pats").innerHTML = Object.entries(BR_PAT).map(([k,v]) => '<button class="chip' + (c.p === k ? " on" : "") + '" data-brp="' + k + '"><b>' + v.n + '</b><span class="small"> ' + v.d + '</span></button>').join("");
  $("br-mins").innerHTML = '<button class="chip' + (c.m === "wk" ? " on" : "") + '" data-brm="wk">This week · ' + mmss(bw.target) + '</button>' + [5,10].map(m => '<button class="chip' + (c.m === m ? " on" : "") + '" data-brm="' + m + '">' + m + ' min</button>').join("") + '<button class="chip' + (c.snd ? " on" : "") + '" data-brs="1">' + (c.snd ? "🔊 Sound on" : "🔇 Sound off") + '</button>';
  $("br-setup").hidden = false; $("br-after").hidden = true; $("br-run").hidden = true; $("br-word").textContent = "Ready"; $("br-left").textContent = ""; $("br-orb").style.transitionDuration = "0s"; $("br-orb").classList.remove("big"); }
function brOpen(){ brPick(); $("bsheet").hidden = false; }
async function brGo(){ const c = brCfg(), pat = BR_PAT[c.p].ph, mins = c.m === "wk" ? brWeek().target : Number(c.m) || 3; $("br-setup").hidden = true; $("br-run").hidden = false;
  if (c.snd){ try { if (navigator.audioSession) navigator.audioSession.type = "playback"; brAC = brAC || new (window.AudioContext || window.webkitAudioContext)(); brAC.resume(); } catch(e){ brAC = null; } }
  try { if (navigator.wakeLock) brLock = await navigator.wakeLock.request("screen"); } catch(e){}
  brStart = Date.now(); brEnd = brStart + mins*60000; let i = 0;
  const step = () => { if (Date.now() >= brEnd && i % pat.length === 0) return brDone(true);
    const [w, sec, big] = pat[i % pat.length]; $("br-word").textContent = w; const o = $("br-orb"); o.style.transitionDuration = sec + "s"; o.classList.toggle("big", !!big); brTone(w === "Hold" ? "hold" : big ? "in" : "out", sec); i++; brT = setTimeout(step, sec*1000); };
  const left = () => { const r = Math.max(0, Math.ceil((brEnd - Date.now())/1000)); $("br-left").textContent = r ? Math.floor(r/60) + ":" + String(r%60).padStart(2,"0") : "last breath"; };
  left(); brTick = setInterval(left, 1000); step(); }
function brStop(){ clearTimeout(brT); clearInterval(brTick); brT = brTick = null; try { brLock && brLock.release(); } catch(e){} brLock = null; }
function brDone(full){ const mins = Math.round((Date.now() - brStart)/6000)/10; brStop(); if (full) brTone("end");
  if (mins >= 1){ const d = todayIso(), cur = Object.assign({date:d}, get("daily", d) || {}), done = (cur.done || []).slice();
    if (habits().some(x => x.id === "breath") && !done.includes("breath")) done.push("breath");
    cur.done = done; cur.breath = Math.round(((cur.breath || 0) + mins)*10)/10; set("daily", d, cur); xpTick("hab-breath-" + d, true, {key:"habit", label:"Breathwork", xp:5}, null); }
  $("br-word").textContent = mins >= 1 ? (full ? "Done. " : "Stopped. ") + Math.round(mins) + " min" : "Stopped"; $("br-left").textContent = mins >= 1 ? "Breathwork ticked for today" : "Under a minute, nothing logged";
  $("br-orb").style.transitionDuration = "1.5s"; $("br-orb").classList.remove("big"); $("br-run").hidden = true;
  if (mins >= 1){ $("br-came").value = ""; $("br-after").hidden = false; return; }
  setTimeout(() => { if (!brT) { $("br-setup").hidden = false; } }, 2500); }
/* Breathe, then write (27 Dec 2026, his reel: the talk with yourself goes on, on paper) */
$("br-skip").addEventListener("click", () => { $("bsheet").hidden = true; });
$("br-keep").addEventListener("click", () => { const v = $("br-came").value.trim(); if (v) capture("After breathing: " + v, $("drop-toast")); $("bsheet").hidden = true; });
$("bsheet").addEventListener("click", e => {
  const pp = e.target.closest("[data-brp]"), mm = e.target.closest("[data-brm]");
  if (pp){ ls("lifeos-breath", Object.assign(brCfg(), {p:pp.dataset.brp})); brPick(); return; }
  if (mm){ ls("lifeos-breath", Object.assign(brCfg(), {m:mm.dataset.brm === "wk" ? "wk" : Number(mm.dataset.brm)})); brPick(); return; }
  if (e.target.closest("[data-brs]")){ const c = brCfg(); ls("lifeos-breath", Object.assign(c, {snd:!c.snd})); brPick(); return; }
  if (e.target.closest("#br-go")){ brGo(); return; }
  if (e.target.closest("#br-stop")){ brDone(false); return; }
  if (e.target.closest("#br-close") || e.target === $("bsheet")){ if (brT) brDone(false); brStop(); $("bsheet").hidden = true; }
});
function habRender(){ $("hsheet-rows").innerHTML = habEdit.map((x,i) => '<div class="er"><input class="field" data-hi="' + i + '" data-hf="em" value="' + esc(x.em || "") + '" aria-label="Emoji" style="width:56px;text-align:center"><input class="field" data-hi="' + i + '" data-hf="t" value="' + esc(x.t) + '" aria-label="Habit"><button class="x" data-hdel="' + i + '" aria-label="Remove ' + esc(x.t) + '">×</button></div>').join(""); }
$("hsheet-rows").addEventListener("input", e => { const i = e.target.dataset.hi; if (i != null) habEdit[i][e.target.dataset.hf] = e.target.value; });
$("hsheet-rows").addEventListener("click", e => { const d = e.target.closest("[data-hdel]"); if (d){ habEdit.splice(Number(d.dataset.hdel),1); habRender(); } });
$("hsheet-add").addEventListener("click", () => { habEdit.push({id:"h" + rid().slice(0,6), t:"New habit", em:"⭐"}); habRender(); const f = $("hsheet-rows").querySelectorAll("[data-hf=t]"); f[f.length-1].select(); });
$("hsheet-done").addEventListener("click", () => { if (habEdit) set("meta","habits",{items:habEdit.filter(x => String(x.t).trim()).map(x => ({id:x.id || "h" + rid().slice(0,6), t:String(x.t).trim(), em:String(x.em || "").trim()})), updated:todayIso()}); habEdit = null; $("hsheet").hidden = true; });
/* Edit win buttons */
let editRows = null;
function sheetRender(){ $("sheet-rows").innerHTML = editRows.map((w,i) => '<div class="er"><input class="field" data-ei="' + i + '" data-ef="label" value="' + esc(w.label) + '" aria-label="Win name"><input class="field" data-ei="' + i + '" data-ef="xp" value="' + esc(w.xp) + '" inputmode="numeric" aria-label="XP"><button class="x" data-edel="' + i + '" aria-label="Remove ' + esc(w.label) + '">×</button></div>').join(""); }
$("home-editWins").addEventListener("click", () => { editRows = winButtons().map(w => Object.assign({}, w)); sheetRender(); $("sheet").hidden = false; });
$("sheet-rows").addEventListener("input", e => { const i = e.target.dataset.ei; if (i == null) return; editRows[i][e.target.dataset.ef] = e.target.dataset.ef === "xp" ? (Number(e.target.value)||0) : e.target.value; });
$("sheet-rows").addEventListener("click", e => { const d = e.target.closest("[data-edel]"); if (d){ editRows.splice(Number(d.dataset.edel),1); sheetRender(); } });
$("sheet-add").addEventListener("click", () => { editRows.push({key:"c" + rid().slice(0,6), label:"New win", xp:10}); sheetRender(); const f = $("sheet-rows").querySelectorAll("[data-ef=label]"); f[f.length-1].select(); });
function closeSheet(){ if (editRows){ saveButtons(editRows.filter(w => String(w.label).trim()).map(w => ({key:w.key || "c" + rid().slice(0,6), label:String(w.label).trim(), xp:Number(w.xp)||0}))); editRows = null; } $("sheet").hidden = true; }
$("sheet-done").addEventListener("click", closeSheet);
$("sheet").addEventListener("click", e => { if (e.target.id === "sheet") closeSheet(); });

/* ---------- Tonight ---------- */
let tnDraft = null, tnTimer = 0;
function renderTonight(){
  const d = todayIso(), doc = tonightDoc(d), done = tonightDays();
  if (!tnDraft || tnDraft.date !== d) tnDraft = {date:d, wins:(doc.wins||[]).slice(), grateful:(doc.grateful||[]).slice(), be:(doc.be||[]).slice()};
  $("tn-date").textContent = dayName(d);
  const start = done[0] || d, s = new Date(start+"T12:00:00");
  const dayN = Math.min(30, Math.round((new Date(d+"T12:00:00") - s)/86400000) + 1);
  $("tn-day").textContent = "day " + dayN + " · " + done.length + " done";
  $("tn-dots").innerHTML = [...Array(30)].map((_,i) => { const di = new Date(s); di.setDate(s.getDate()+i); const iso = localIso(di); return '<i class="' + (done.includes(iso) ? "ok" : iso === d ? "now" : iso < d ? "miss" : "") + '" title="' + iso + '"></i>'; }).join("");
  const N = {wins:5, grateful:5, be:5};
  // Who do I want to be: he writes them out himself each night; the faint hint in each box is his own line from the last night he wrote one.
  const lastBe = (all("tonight").filter(t => t.id < d && (t.be||[]).some(Boolean)).sort((a,c) => c.id.localeCompare(a.id))[0] || {}).be || [];
  const hint = (k, i) => k === "be" && lastBe[i] ? lastBe[i] : (i+1) + ".";
  const box = (k, el) => { if (document.activeElement && document.activeElement.dataset && document.activeElement.dataset.tk === k) return; $(el).innerHTML = [...Array(N[k])].map((_,i) => '<input class="field line" data-tk="' + k + '" data-ti="' + i + '" placeholder="' + esc(hint(k, i)) + '" value="' + esc(tnDraft[k][i] || "") + '" enterkeyhint="next">').join(""); };
  box("wins","tn-wins"); box("grateful","tn-grat"); box("be","tn-be");
  const wn = tnDraft.wins.filter(x => x && x.trim()).length, gn = tnDraft.grateful.filter(x => x && x.trim()).length, bn = tnDraft.be.filter(x => x && x.trim()).length;
  $("tn-wn").textContent = wn + " / 5"; $("tn-gn").textContent = gn + " / 5"; $("tn-bn").textContent = bn + " / 5";
  $("tn-done").textContent = doc.done ? "Saved · +" + (doc.xp || 0) + " ✓ (tap to update)" : "Save tonight · +" + 2*(wn+gn+bn);
  $("tn-past").innerHTML = all("tonight").filter(t => t.id !== d && ((t.wins||[]).some(Boolean) || (t.grateful||[]).some(Boolean) || (t.be||[]).some(Boolean))).sort((a,c) => c.id.localeCompare(a.id)).slice(0,7).map(t => '<details class="past"><summary class="row"><span class="t">' + esc(dayName(t.id)) + '<span>' + (t.wins||[]).filter(Boolean).length + ' wins · ' + (t.grateful||[]).filter(Boolean).length + ' grateful</span></span><span>›</span></summary><div class="small pastlist">' + [["Wins", t.wins], ["Grateful for", t.grateful], ["Who I want to be", t.be]].filter(([,l]) => (l||[]).some(Boolean)).map(([h,l]) => '<b>' + h + '</b>' + l.filter(Boolean).map(x => '<div class="pl">· ' + esc(x) + '</div>').join("")).join("") + '</div></details>').join("") || '<div class="empty">Your past nights show here.</div>';
}
function tnSave(){ const d = tnDraft.date, cur = get("tonight", d) || {}; set("tonight", d, Object.assign({}, cur, {date:d, wins:tnDraft.wins, grateful:tnDraft.grateful, be:tnDraft.be, at:nowIso()})); }
document.addEventListener("input", e => { const k = e.target.dataset && e.target.dataset.tk; if (!k) return; tnDraft[k][Number(e.target.dataset.ti)] = e.target.value;
  const wn = tnDraft.wins.filter(x => x && x.trim()).length, gn = tnDraft.grateful.filter(x => x && x.trim()).length, bn = tnDraft.be.filter(x => x && x.trim()).length; $("tn-wn").textContent = wn + " / 5"; $("tn-gn").textContent = gn + " / 5"; $("tn-bn").textContent = bn + " / 5"; $("tn-done").textContent = "Save tonight · +" + 2*(wn+gn+bn);
  clearTimeout(tnTimer); tnTimer = setTimeout(tnSave, 700); });
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.dataset && e.target.dataset.tk){ e.preventDefault(); const n = e.target.nextElementSibling; if (n) n.focus(); else e.target.blur(); } });
$("tn-done").addEventListener("click", () => {
  const d = tnDraft.date, n = tnDraft.wins.slice(0,5).filter(x => x && x.trim()).length + tnDraft.grateful.slice(0,5).filter(x => x && x.trim()).length + tnDraft.be.slice(0,5).filter(x => x && x.trim()).length, cur = get("tonight", d) || {};
  if (!n){ $("tn-toast").textContent = "Write one line, even a small one."; return; }
  clearTimeout(tnTimer); const wid = "tonight-" + d, old = cur.win && cur.win !== wid ? get("wins", cur.win) : null, prev = cur.xp != null ? cur.xp : (old ? Number(old.xp)||0 : 0), xp = Math.max(2*n, prev), gain = xp - prev;
  if (old) del("wins", cur.win);
  set("wins", wid, {key:"tonight", label:"Tonight · " + n + " lines", xp, date:d, at:nowIso(), synced:false});
  set("tonight", d, Object.assign({}, cur, {date:d, wins:tnDraft.wins, grateful:tnDraft.grateful, be:tnDraft.be, done:true, xp, at:nowIso()}));
  if (gain > 0) pop(gain, $("tn-done"));
  $("tn-toast").textContent = gain > 0 ? "Saved. +" + gain + "." : "Saved.";
});

/* ---------- Health ---------- */
let pick = null, draft = {}, strEx = null;
function weekDays(){ const m = dayNow(); m.setDate(m.getDate() - ((m.getDay()+6)%7)); return [...Array(7)].map((_,i) => { const d = new Date(m); d.setDate(m.getDate()+i); return d; }); }
function lastFor(n){ const sets = all("sets").sort((a,b) => String(b.at).localeCompare(String(a.at))); for (const s of sets){ const e = (s.ex||[]).find(x => x.n === n && x.kg != null); if (e) return e; } return null; }
function spark(pts, opts){
  if (pts.length < 2) return '<div class="empty" style="padding:14px 0">' + (opts.empty || "Log twice and your line appears here.") + '</div>';
  const W = 300, H = 80, xs = pts.map((_,i) => i/(pts.length-1)*W), vs = pts.map(p => p.v), lo = Math.min(...vs), hi = Math.max(...vs), rng = (hi - lo) || 1;
  const ys = vs.map(v => H - 8 - (v - lo)/rng*(H - 16));
  return '<svg viewBox="-6 0 312 ' + H + '" width="100%" height="' + H + '" role="img" aria-label="' + esc(opts.label) + '"><polyline fill="none" stroke="var(--glow)" stroke-width="2.5" stroke-linejoin="round" points="' + xs.map((x,i) => x.toFixed(1)+","+ys[i].toFixed(1)).join(" ") + '"/><circle cx="' + xs[xs.length-1] + '" cy="' + ys[ys.length-1] + '" r="4" fill="var(--glow)"/></svg><div class="bl"><span>' + esc(fmt(pts[0].d)) + '</span><span style="text-align:right">' + esc(fmt(pts[pts.length-1].d)) + '</span></div>';
}
/* ---------- 10K (27 Nov 2026): race Sun 10 Jan 2027, plan in meta/run, paces from his latest 5K ---------- */
const secOf = t => secOfT(t);
const clock = s => Math.floor(s/60) + ":" + String(Math.round(s%60)).padStart(2,"0");
function runPaces(r){ const t5 = secOf(r.tt5k) || secOf(r.best5k) || 1500, p5 = t5/5, goal = (secOf((r.goal||{}).proud) || 3000)/10;
  return {easy:clock(p5*1.25) + " to " + clock(p5*1.33), tempo:clock(p5*1.07), fast:clock(p5*0.93), goal:clock(goal), pred:clock(t5*Math.pow(2,1.06))}; }
function renderRun(){ const r = get("meta","run"); if (!r || !r.plan){ $("body-run").hidden = true; return; } $("body-run").hidden = false;
  const today = todayIso(), wkI = Math.max(0, r.plan.findIndex((w,i) => !r.plan[i+1] || r.plan[i+1].mon > today)), w = r.plan[wkI], pc = runPaces(r);
  const days = Math.round((new Date(r.race + "T12:00:00") - new Date(today + "T12:00:00"))/86400000), runs = all("wins").filter(x => x.key === "run" && x.run);
  const fill = t => String(t).replace(/\{(easy|tempo|fast|goal)\}/g, (_,k) => pc[k]);
  $("body-run").innerHTML = '<div class="lab"><span>10K · Sun 10 Jan · ' + (days > 0 ? days + " days" : days === 0 ? "today" : "done") + '</span><span>Week ' + (wkI+1) + ' of ' + r.plan.length + '</span></div>' +
    '<div class="small" style="margin-bottom:8px">Proud: ' + esc((r.goal||{}).proud || "") + ' · OK: ' + esc((r.goal||{}).ok || "") + ' · your 5K says about ' + pc.pred + ' today' + (r.tt5k ? "" : " (time trial sets it)") + '</div>' +
    (today < w.mon ? '<div class="small" style="margin-bottom:6px">Starts Mon ' + fmt(w.mon) + '.</div>' : "") +
    w.runs.map(x => { const d = runs.find(y => y.run === x.id);
      return '<div class="step' + (d ? " done" : "") + '"><button class="tick' + (d ? " on" : "") + '" data-run="' + esc(x.id) + '" aria-label="' + (d ? "Undo: " : "Done: ") + esc(x.t) + '">' + (d ? "✓" : "") + '</button><span class="t"><b style="font-weight:500">' + esc(x.t) + '</b><span>' + esc(fill(x.d)) + '</span>' +
        (x.tt || x.race ? '<span class="cap" style="margin-top:6px"><input class="field" data-rtime="' + (x.race ? "race" : "tt5k") + '" placeholder="24:40" inputmode="text" autocomplete="off" value="' + esc(x.race ? (r.raceTime || "") : (r.tt5k || "")) + '" aria-label="Time"><button class="btn solid" data-rsave="' + (x.race ? "race" : "tt5k") + '">Save</button></span>' : "") + '</span><span></span></div>'; }).join("") +
    runLogHtml(r, w, runs) +
    '<details style="margin-top:8px"><summary class="small">Whole plan ▾</summary>' + r.plan.map((wk,i) => '<div class="small" style="margin-top:6px"><b style="color:var(--fg);font-weight:500">Week ' + (i+1) + ' · ' + fmt(wk.mon) + '</b><br>' + wk.runs.map(x => (runs.some(y => y.run === x.id) ? "✓ " : "") + esc(x.t)).join(" · ") + '</div>').join("") +
    '<div class="small" style="margin-top:8px">' + esc(r.rule || "") + '</div></details>';
}
/* Log your own run (29 Nov 2026, his Google Task: "let me log own runs, and feedback even better"). One form: km + time, counts as a plan run or an extra, so no run is ever logged twice. */
/* Any way he types a time (30 Nov 2026: the iPhone number pad has no colon, so "1:06:00" could not be typed): 1h06, 1h06m30, 1:06:00, 58:29, 58.29, 58,29, 66 (minutes), 5829 (mmss), 10600 (hmmss). */
const secOfT = t => { let v = String(t || "").trim().toLowerCase().replace(/\s+/g, "").replace(/min$|m$/, ""); if (!v) return null; let m;
  if ((m = v.match(/^(\d{1,2})h(\d{1,2})?(?:m(\d{1,2})?)?$/))) return Number(m[1])*3600 + Number(m[2]||0)*60 + Number(m[3]||0);
  if ((m = v.match(/^(?:(\d{1,2})[:.,])?(\d{1,3})[:.,](\d{2})$/))) return Number(m[1]||0)*3600 + Number(m[2])*60 + Number(m[3]);
  if ((m = v.match(/^\d+$/))){ const n = Number(v); if (v.length <= 3) return n*60; if (v.length === 4) return Math.floor(n/100)*60 + n%100; if (v.length === 5) return Math.floor(n/10000)*3600 + Math.floor(n/100)%100*60 + n%100; }
  return null; };
const clockT = sec => sec >= 3600 ? Math.floor(sec/3600) + ":" + String(Math.floor(sec%3600/60)).padStart(2,"0") + ":" + String(Math.round(sec%60)).padStart(2,"0") : Math.floor(sec/60) + ":" + String(Math.round(sec%60)).padStart(2,"0");
let runFix = null, runLogOpen = false; // id of a logged run being corrected (30 Nov 2026: his 11 km said 58:29, it was 1h06)
function runLogHtml(r, w, runs){
  const open = w.runs.filter(x => !x.race && !runs.some(y => y.run === x.id)), recent = all("wins").filter(x => x.key === "run" && x.km).sort((a,b) => (b.at||"").localeCompare(a.at||"")).slice(0,3);
  return '<details class="runlog"' + (runFix || runLogOpen ? " open" : "") + ' style="margin-top:10px"><summary class="lab" style="margin:0"><span>Log a run · your own or a plan one</span></summary><div style="margin-top:8px">' +
    '<div class="cap"><input class="field" id="rl-km" placeholder="km" inputmode="decimal" aria-label="Distance in km" style="max-width:70px"><input class="field" id="rl-t" placeholder="58:29 or 1h06" inputmode="text" autocomplete="off" aria-label="Time" style="max-width:90px">' +
    '<select class="field" id="rl-as" aria-label="Counts as">' + open.map(x => '<option value="' + esc(x.id) + '">' + esc(x.t.replace(/, or a run club$/, "")) + '</option>').join("") + '<option value="">Extra run</option></select></div>' +
    '<input class="field" id="rl-n" placeholder="What was it? Run club, trail… (optional)" aria-label="Run name" style="margin-top:8px;width:100%">' +
    '<button class="btn solid" data-rlog="1" style="width:100%;margin-top:8px">' + (runFix ? "Save the fix" : "Log it") + '</button>' +
    '<div class="small" id="rl-fb" style="margin-top:8px">' + (recent[0] && recent[0].date === todayIso() && recent[0].fb ? esc(recent[0].fb) : "") + '</div>' +
    (recent.length ? '<div class="small" style="margin-top:6px">' + recent.map(x => '<div class="rrow"><span>' + esc(fmt(x.date)) + ' · ' + (x.name ? esc(x.name) + ' · ' : '') + esc(x.km) + ' km · ' + esc(x.time) + ' · ' + esc(x.pace) + '/km</span><button class="chip sm" data-rfix="' + esc(x.id) + '">Fix</button></div>').join("") + '</div>' : "") + '</div></details>';
}
function runFeedback(r, plan, km, sec){
  const t5 = secOf(r.tt5k) || secOf(r.best5k) || 1500, p5 = t5/5, e1 = p5*1.25, e2 = p5*1.33, g = (secOf((r.goal||{}).proud) || 3000)/10, p = sec/km, out = [];
  const kind = !plan ? "extra" : plan.tt ? "tt" : /easy|long|club/i.test(plan.t) ? "easy" : "hard";
  if (kind === "tt") out.push("5K time trial saved: every pace in the plan just moved to it.");
  else if (kind === "easy" || kind === "extra"){
    if (p < e1 - 10) out.push("That was " + clock(p) + "/km, quicker than easy (" + clock(e1) + " to " + clock(e2) + "). Slower next time: easy days are what make the fast days work.");
    else if (p <= e2 + 20) out.push("Right in the easy zone at " + clock(p) + "/km. Exactly the job.");
    else out.push("Nice and easy at " + clock(p) + "/km. Time on your feet counts.");
  } else out.push(clock(p) + "/km average including warm-up and jogs. Judge the reps by feel: goal pace is " + clock(g) + "/km.");
  if (p <= g && kind !== "hard") out.push("That's at or under goal pace (" + clock(g) + "/km): sub-50 speed.");
  if (km >= 10) out.push("Double digits. The distance is already in your legs.");
  return out.join(" ");
}
document.addEventListener("click", e => {
  const lg = e.target.closest("[data-rlog]");
  if (lg){ runLogOpen = true; const r = get("meta","run"), km = Number(String($("rl-km").value).replace(",", ".")), sec = secOfT($("rl-t").value), as = $("rl-as").value;
    if (!(km > 0) || !sec){ toast($("body-toast"), "Type the km and the time, like 11 and 1h06, or 8.2 and 44:30."); return; }
    const plan = as ? r.plan.flatMap(w => w.runs).find(y => y.id === as) : null, pace = clock(sec/km), time = clockT(sec);
    const fb = runFeedback(r, plan, km, sec);
    if (plan && plan.tt && Math.abs(km - 5) < 0.6) update("meta","run", {tt5k: clock(sec * 5/km), ttDate: todayIso()});
    const name = ($("rl-n").value || "").trim(), label = "Run · " + (name ? name + " · " : plan ? plan.t.replace(/, or a run club$/, "") + " · " : "") + km + " km · " + time;
    if (runFix && get("wins", runFix)){ update("wins", runFix, {label, run: as || null, km, time, pace, fb, name: name || null}); runFix = null; toast($("body-toast"), "Run fixed: " + km + " km in " + time + "."); setTimeout(() => { const f = $("rl-fb"); if (f) f.textContent = fb; }, 60); return; }
    const wid = add("wins", {key:"run", label, name: name || undefined, run: as || undefined, km, time, pace, fb, xp:20, date:todayIso(), at:nowIso(), synced:false});
    pop(20, lg); toast($("body-toast"), "Run logged. +20 XP", () => del("wins", wid)); setTimeout(() => { const f = $("rl-fb"); if (f) f.textContent = fb; }, 60); return; }
  const fx = e.target.closest("[data-rfix]");
  if (fx){ const x = get("wins", fx.dataset.rfix); if (!x) return; runFix = fx.dataset.rfix; render(); const sel = $("rl-as"); if (x.run && sel && ![...sel.options].some(o => o.value === x.run)){ const r0 = get("meta","run"), p0 = r0.plan.flatMap(w => w.runs).find(y => y.id === x.run); if (p0) sel.insertAdjacentHTML("afterbegin", '<option value="' + esc(x.run) + '">' + esc(p0.t.replace(/, or a run club$/, "")) + '</option>'); }
    $("rl-km").value = x.km || ""; $("rl-t").value = x.time || ""; $("rl-n").value = x.name || ""; if (sel) sel.value = x.run || ""; $("rl-t").focus(); toast($("body-toast"), "Change what's wrong, then Save the fix."); return; }
  const t = e.target.closest("[data-run]");
  if (t){ const r = get("meta","run"), x = r.plan.flatMap(w => w.runs).find(y => y.id === t.dataset.run), d = all("wins").find(y => y.key === "run" && y.run === x.id);
    if (d){ del("wins", d.id); return; } add("wins", {key:"run", label:"Run · " + x.t, run:x.id, xp:20, date:todayIso(), at:nowIso(), synced:false}); pop(20, t); return; }
  if (e.target.closest("[data-runx]")){ const b = e.target.closest("[data-runx]"), wid = add("wins", {key:"run", label:"Run · extra", xp:20, date:todayIso(), at:nowIso(), synced:false}); pop(20, b); toast($("body-toast"), "Extra run logged. +20 XP", () => del("wins", wid)); return; }
  const sv = e.target.closest("[data-rsave]");
  if (sv){ const k = sv.dataset.rsave, v = (document.querySelector('[data-rtime="' + k + '"]') || {}).value || "";
    if (!secOf(v)){ toast($("body-toast"), "Type it as minutes:seconds, like 24:40."); return; }
    update("meta","run", k === "race" ? {raceTime:v.trim()} : {tt5k:v.trim(), ttDate:todayIso()}); toast($("body-toast"), k === "race" ? "Race time saved." : "5K saved. Every pace in the plan just updated."); }
});
function renderBody(){
  renderRun();
  const b = get("meta","body") || {}, days = weekDays(), isos = days.map(localIso);
  const gyms = all("wins").filter(w => w.key === "gym" || w.key === "padel" || w.key === "run"), wk = gyms.filter(g => isos.includes(g.date));
  $("body-updated").textContent = b.updated ? "Updated " + b.updated : "";
  $("body-weekLab").textContent = "This week · " + wk.length + " of " + (b.minPerWeek || 2) + " minimum";
  $("body-week").innerHTML = days.map(d => { const di = localIso(d), g = wk.find(x => x.date === di); return '<div class="day' + (g ? " on" : "") + (di === todayIso() ? " today" : "") + '">' + d.toLocaleDateString("en-GB",{weekday:"short"}) + '<b>' + (g ? (g.key === "padel" ? "P" : g.key === "run" ? "R" : (g.session || "✓")) : d.getDate()) + '</b></div>'; }).join("");
  const plan = b.plan || [], lastG = gyms.filter(g => g.session).sort((a,c) => String(c.at).localeCompare(String(a.at)))[0];
  let ni = plan.findIndex(p => p.id === (lastG ? lastG.session : b.lastSession)); ni = plan.length ? (ni + 1) % plan.length : -1;
  const sel = plan.find(p => p.id === pick) || plan[ni];
  $("body-gymLab").textContent = plan[ni] ? "Gym · next up " + plan[ni].id + (plan[ni].short ? " · " + plan[ni].short : "") : "Gym";
  $("body-picks").innerHTML = plan.map((p,i) => '<button class="pick' + (sel && p.id === sel.id ? " on" : "") + '" data-pick="' + esc(p.id) + '"><b>' + esc(p.id) + '</b><span>' + esc(i === ni ? "Next up" : (p.short || "")) + '</span></button>').join("");
  if (!document.activeElement || !document.activeElement.classList.contains("num"))
    $("body-ex").innerHTML = sel ? (sel.exercises || []).map(e => { const l = lastFor(e.n), d = draft[e.n] || {}, beat = l && d.kg != null && d.reps != null && d.kg !== "" && d.reps !== "" && (d.kg > l.kg || (d.kg >= l.kg && d.reps > l.reps));
      return '<div class="ex' + (beat ? " beat" : "") + '" data-exn="' + esc(e.n) + '"><span class="t">' + esc(e.n) + '<span>' + esc(e.s) + (l ? " · last " + l.kg + " kg × " + l.reps : " · first time: set your baseline") + '</span></span><span style="display:flex;gap:6px">' + (l ? '<button class="same' + (d.kg === l.kg && d.reps === l.reps ? " on" : "") + '" data-same="' + esc(e.n) + '" aria-label="Same as last time for ' + esc(e.n) + '">✓</button>' : "") + '<input class="num" data-n="' + esc(e.n) + '" data-f="kg" type="number" step="0.5" inputmode="decimal" placeholder="kg" aria-label="' + esc(e.n) + ' kg" value="' + esc(d.kg ?? "") + '"><input class="num" data-n="' + esc(e.n) + '" data-f="reps" type="number" inputmode="numeric" placeholder="reps" aria-label="' + esc(e.n) + ' reps" value="' + esc(d.reps ?? "") + '" style="width:58px"></span></div>'; }).join("") : '<div class="empty">Your plan shows here after the first sync.</div>';
  // Strength line
  const names = [...new Set(plan.flatMap(p => (p.exercises||[]).map(e => e.n)))];
  if (!strEx || !names.includes(strEx)) strEx = names[0];
  const pts = all("sets").sort((a,c) => String(a.at).localeCompare(String(c.at))).map(s => { const e = (s.ex||[]).find(x => x.n === strEx && x.kg != null); return e ? {d:s.date, v:e.kg} : null; }).filter(Boolean);
  $("body-strN").textContent = pts.length >= 2 ? (pts[pts.length-1].v - pts[0].v >= 0 ? "+" : "") + (pts[pts.length-1].v - pts[0].v) + " kg since " + fmt(pts[0].d) : "";
  $("body-chart").innerHTML = spark(pts, {label:strEx + " weight over time", empty:"Log " + esc(strEx || "an exercise") + " twice and your strength line appears here."});
  $("body-strPick").innerHTML = names.map(n => '<button class="chip sm' + (n === strEx ? " on" : "") + '" data-str="' + esc(n) + '">' + esc(n) + '</button>').join("");
  // Fuel
  const F = [{k:"wcr",t:"Morning water + creatine 10 g"},{k:"breakfast",t:"Breakfast"},{k:"lunch",t:"Lunch"},{k:"dinner",t:"Dinner"},{k:"shake",t:"Protein yogurt"}];
  const td = get("fuel", todayIso()) || {};
  $("body-fuelN").textContent = "Food today · " + F.filter(f => td[f.k]).length + " of " + F.length + " · +2 each";
  $("body-fuel").innerHTML = F.map(f => '<button class="chip sm' + (td[f.k] ? " on" : "") + '" data-fuel="' + esc(f.k) + '">' + (td[f.k] ? "✓ " : "") + esc(f.t) + '</button>').join("");
  // Weight
  const ws = all("weights").filter(w => w.kg).sort((a,c) => String(a.date).localeCompare(String(c.date)));
  $("body-kgNow").textContent = ws.length ? ws[ws.length-1].kg + " kg · " + fmt(ws[ws.length-1].date) : "";
  $("body-wchart").innerHTML = spark(ws.map(w => ({d:w.date, v:w.kg})), {label:"Weight over time", empty:"Two Saturdays in, your weight line appears here."});
  $("body-rules").innerHTML = (b.rules || []).map(r => '<div class="row" style="display:block"><b style="font-weight:500">' + esc(r.t) + '</b><div class="small">' + esc(r.w || "") + '</div></div>').join("");
  return sel;
}
document.addEventListener("click", e => {
  const sm = e.target.closest("[data-same]"); if (sm){ const l = lastFor(sm.dataset.same); if (!l) return; const d = draft[sm.dataset.same] || {}; draft[sm.dataset.same] = (d.kg === l.kg && d.reps === l.reps) ? {} : {kg:l.kg, reps:l.reps}; render(); return; }
  const p = e.target.closest("[data-pick]"); if (p){ pick = p.dataset.pick; draft = {}; render(); return; }
  const s = e.target.closest("[data-str]"); if (s){ strEx = s.dataset.str; render(); return; }
  const f = e.target.closest("[data-fuel]"); if (f){ const d = todayIso(), cur = Object.assign({}, get("fuel", d) || {}); cur[f.dataset.fuel] = !cur[f.dataset.fuel]; cur.date = d; set("fuel", d, cur); xpTick("fuel-" + f.dataset.fuel + "-" + d, cur[f.dataset.fuel], {key:"fuel", label:"Fuel · " + f.textContent.replace(/^✓ /,""), xp:2}, f); }
});
$("body-ex").addEventListener("input", e => { const i = e.target.closest(".num"); if (!i) return; (draft[i.dataset.n] = draft[i.dataset.n] || {})[i.dataset.f] = i.value === "" ? "" : Number(i.value);
  const row = i.closest(".ex"), l = lastFor(i.dataset.n), d = draft[i.dataset.n]; row.classList.toggle("beat", !!(l && d.kg !== "" && d.reps !== "" && d.kg != null && d.reps != null && (d.kg > l.kg || (d.kg >= l.kg && d.reps > l.reps)))); });
$("body-finish").addEventListener("click", () => {
  const sel = renderBody(); if (!sel) return;
  const ex = []; document.querySelectorAll("#body-ex .num[data-f=kg]").forEach(i => { const r = document.querySelector('#body-ex .num[data-f=reps][data-n="' + CSS.escape(i.dataset.n) + '"]'); const kg = i.value === "" ? null : Number(i.value), reps = r && r.value !== "" ? Number(r.value) : null; if (reps != null || kg != null) ex.push({n:i.dataset.n, kg, reps}); });
  const at = nowIso(), sid = add("sets", {date:todayIso(), at, session:sel.id, ex});
  const wid = add("wins", {key:"gym", label:"Gym · " + sel.id, session:sel.id, xp:20, date:todayIso(), at, synced:false});
  draft = {}; pick = null; pop(20, $("body-finish"));
  toast($("body-toast"), esc(sel.id) + " logged, " + ex.length + " exercises. +20 XP", () => { del("wins", wid); del("sets", sid); });
});
$("body-saveKg").addEventListener("click", () => { const v = parseFloat($("body-kg").value);
  if (!(v >= 40 && v <= 150)){ $("body-kgToast").textContent = "Enter your weight in kg, like 76.4."; return; }
  set("weights", todayIso(), {date:todayIso(), kg:Math.round(v*10)/10, synced:false}); $("body-kg").value = ""; const had = !!get("wins", "kg-" + todayIso()); xpTick("kg-" + todayIso(), true, {key:"weigh", label:"Weighed in", xp:5}, $("body-saveKg")); $("body-kgToast").textContent = "Saved " + (Math.round(v*10)/10) + " kg." + (had ? "" : " +5"); });

/* ---------- Money ---------- */
function subsPart(m){ return ((m.burn || {}).parts || []).find(p => /subscri/i.test(p.t)); }
function subsTotal(m){ const p = subsPart(m); if (!p) return 0; const s = (p.items || []).reduce((a,i) => a + num(i.v), 0); return s || num(p.v); }
const TAX = 0.285; // French micro-entreprise, BNC libéral, 2026: URSSAF 26.1% + versement libératoire 2.2% + formation 0.2%. ACRE (asked for, not confirmed) would roughly halve the URSSAF part. Estimate.
const BIG = ["Watches","Trips"];
let moMonth = null;
/* ---------- The Treasury (2027 forecast, 20 Dec 2026) and this month's buys ----------
   meta/money.forecast holds the inputs; buys are logged from any Claude chat (tools/log_buy.py).
   All after tax; only "invoiced" is before tax (forecast.aside is set aside). No ceiling: the ladder
   always shows the next rung above where you are. */
const e50 = n => (n < 0 ? "−€" : "€") + Math.abs(Math.round(n / 50) * 50).toLocaleString("en-GB");
let treOpen = false, trePick = "likely";
function treProject(F, inv){
  const buys = all("buys"), set = F.set || "2026-12-20";
  const off = m => buys.filter(b => !b.plan && (b.date || "") >= set && (m === 0 ? b.date < "2027-01" : (b.date || "").slice(0,7) === "2027-" + String(m).padStart(2,"0"))).reduce((a,b) => a + (b.eur || 0), 0);
  let c = F.cashNow - F.oneoffs.filter(o => o.m === 0).reduce((a,o) => a + o.eur, 0) - off(0); const p = [c];
  for (let m = 1; m <= 12; m++){ c += inv * (1 - F.aside) - F.burn.target - (F.bets || 0); F.oneoffs.filter(o => o.m === m).forEach(o => c -= o.eur); c -= off(m); p.push(c); }
  return p;
}
function renderTreasury(m){
  const F = m.forecast, el = $("mo-tre");
  el.hidden = !F; if (!F) return;
  const inv = F.invoiced[trePick] || F.invoiced.likely, L = treProject(F, inv), lo = treProject(F, F.invoiced.low), hi = treProject(F, F.invoiced.high), end = L[12];
  const oneTot = F.oneoffs.reduce((a,o) => a + o.eur, 0), need = t => ((t - F.cashNow + oneTot) / 12 + F.burn.target + (F.bets || 0)) / (1 - F.aside);
  const rungs = F.rungs || [], nxt = rungs.find(r => r.eur > end) || rungs[rungs.length - 1] || {eur: end * 1.5, t: "Next"};
  const w = 320, h = 64, mn = Math.min(...lo, ...L), mx = Math.max(...hi, ...L), X = i => i / 12 * w, Y = v => h - 4 - (v - mn) / ((mx - mn) || 1) * (h - 8);
  const d = p => p.map((v,i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1)).join("");
  const band = d(hi) + lo.slice().reverse().map((v,i) => "L" + X(12 - i).toFixed(1) + " " + Y(v).toFixed(1)).join("") + "Z";
  const M = "JFMAMJJASOND", S = [["low","Low"],["likely","Likely"],["high","High"],["breakout","Breakout"]].filter(([k]) => F.invoiced[k]);
  let html = '<button class="tre-hd" id="mo-treTap" aria-expanded="' + treOpen + '"><span class="k">💰 The Treasury · 2027</span><span class="op">' + (treOpen ? "Close" : "Open") + ' ›</span></button>' +
    '<div class="tre-big">' + e50(end) + '</div><div class="tre-s">on 31 Dec 2027, ' + (trePick === "likely" ? "likely case" : trePick + " case") + ', after tax, every trip and the Sprite</div>' +
    '<svg class="tre-line" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none"><path d="' + band + '" fill="#ffe6a0" fill-opacity=".08"/><path d="' + d(L) + '" fill="none" stroke="#ffd46b" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>' +
    '<div class="tre-prog"><i style="width:' + Math.min(100, Math.max(0, end / nxt.eur * 100)) + '%"></i></div>' +
    '<div class="tre-ps"><span>' + e50(end) + ' of ' + e50(nxt.eur) + ', ' + esc((nxt.t || "").toLowerCase()) + '</span><span>no ceiling ↑</span></div>' +
    '<div class="tre-qs">' + (F.quarters || []).map(q => '<span>' + esc(q.q) + '<b>' + esc(q.t.split(",")[0].split(" or ")[0]) + '</b></span>').join("") + '</div>';
  if (treOpen){
    html += '<div class="tre-more">' +
      '<div class="tre-chips">' + S.map(([k,t]) => '<button data-tpick="' + k + '" class="' + (trePick === k ? "on" : "") + '">' + t + ' · ' + e50(F.invoiced[k]) + '</button>').join("") + '</div>' +
      '<div class="small">Invoiced a month, before tax. ' + Math.round(F.aside * 100) + '% set aside for URSSAF and income tax. Everything else here is after tax.</div>' +
      '<div class="lab" style="margin-top:16px"><span>The ladder · no ceiling</span></div>' +
      rungs.filter((r, i) => end >= r.eur || i <= rungs.indexOf(nxt) + 1).reverse().map(r => '<div class="row"><span class="t">' + e50(r.eur) + ' · ' + esc(r.t) + '<span>' + esc(r.line || "") + '</span></span><span class="small">' + (end >= r.eur ? "✓ on this path" : "needs " + e50(need(r.eur)) + "/mo") + '</span></div>').join("") +
      '<div class="lab" style="margin-top:16px"><span>A trip every quarter</span></div>' +
      (F.quarters || []).map(q => '<div class="row"><span class="t">' + esc(q.q) + ' · ' + esc(q.t) + '<span>' + esc(q.sub || "") + '</span></span><span>~' + e50(q.eur) + '</span></div>').join("") +
      '<div class="lab" style="margin-top:16px"><span>What goes out in 2027</span></div>' +
      F.oneoffs.filter(o => o.m > 0).map(o => '<div class="row"><span class="t">' + esc(o.t) + '</span><span' + (o.eur < 0 ? ' class="in"' : "") + '>' + M[o.m - 1] + ' · ' + (o.eur < 0 ? "+" + e50(-o.eur) : o.eur ? e50(o.eur) : "work") + '</span></div>').join("") +
      (F.us ? '<div class="small" style="margin-top:12px">🇺🇸 ' + esc(F.us.t) + ': ' + esc(F.us.note) + '</div>' : "") +
      '<div class="small" style="margin-top:8px">Spending guard: ' + e50(F.burn.target) + ' a month, amber past ' + e50(F.burn.amber) + ', red past ' + e50(F.burn.ceiling) + '. On spending, never on earning. Estimates.</div></div>';
  }
  el.innerHTML = html;
  $("mo-treTap").onclick = () => { treOpen = !treOpen; renderTreasury(m); };
  el.querySelectorAll("[data-tpick]").forEach(b => b.onclick = () => { trePick = b.dataset.tpick; renderTreasury(m); });
}
let buysOpen = false;
function renderBuys(m){
  const F = m.forecast || {oneoffs: []}, mo = todayIso().slice(0,7), el = $("mo-buys");
  const buys = all("buys").filter(b => (b.date || "").startsWith(mo)).sort((a,b) => (b.date || "").localeCompare(a.date || ""));
  const mIdx = mo === "2026-12" ? 0 : (mo.startsWith("2027-") ? Number(mo.slice(5)) : -1);
  const toBuy = F.oneoffs.filter(o => o.m === mIdx && o.s !== "spent" && !(o.eur < 0) && !buys.some(b => b.t === o.t));
  el.hidden = !buys.length && !toBuy.length; if (el.hidden) return;
  const spent = buys.reduce((a,b) => a + (b.eur || 0), 0), left = toBuy.reduce((a,o) => a + o.eur, 0);
  el.innerHTML = '<button class="buys-hd" id="mo-buysTap" aria-expanded="' + buysOpen + '"><span><b>This month\'s buys</b><span class="small">' + buys.length + ' logged' + (toBuy.length ? ' · ' + toBuy.length + ' to buy' : "") + '</span></span><span class="small">' + eur(spent) + ' spent' + (left ? ' · ' + eur(left) + ' to go' : "") + ' <i>' + (buysOpen ? "⌄" : "›") + '</i></span></button>' +
    (buysOpen ? toBuy.map(o => '<div class="row"><span class="t">' + esc(o.t) + '</span><span><em class="tag tb">to buy</em> ' + eur(o.eur) + '</span></div>').join("") +
      buys.map(b => '<div class="row"><span class="t">' + esc(b.t) + '<span>' + esc(fmt(b.date)) + (b.cur && b.cur !== "EUR" ? " · " + (b.cur === "GBP" ? "£" : "$") + Math.round(b.amount) : "") + '</span></span><span>' + eur(b.eur) + '</span></div>').join("") +
      '<div class="small" style="margin-top:10px">Say "bought X, €Y" in any Claude chat and it lands here.</div>' : "");
  $("mo-buysTap").onclick = () => { buysOpen = !buysOpen; renderBuys(m); };
}
function renderMoney(){
  const m = get("meta","money") || {}, burn = (m.burn || {}).eur || 0, subs = subsTotal(m), cuts = get("meta","subCuts") || {};
  $("mo-updated").textContent = m.updated ? "Updated " + m.updated : "";
  renderTreasury(m); renderBuys(m);
  const sk = m.skillSpend || null;
  $("mo-tiles").innerHTML =
    '<div class="tile3"><div class="hd"><span>Saved</span></div><div><div class="n">' + esc(m.saved || "to fill") + '</div><div class="small">' + (m.emergencyFund ? "✓ emergency fund covered" : "emergency fund: to set") + '</div></div></div>' +
    '<div class="tile3"><div class="hd"><span>Spending</span></div><div><div class="n">' + eur(burn) + '</div><div class="small">a month, all in</div></div></div>' +
    '<button class="tile3" id="mo-subsJump"><div class="hd"><span>Subscriptions</span><span>›</span></div><div><div class="n">' + eur(subs) + '</div><div class="small">' + eur(subs*12) + ' a year</div></div></button>' +
    '<div class="tile3"><div class="hd"><span>On your skills</span></div><div><div class="n">' + (sk ? eur(sk.v) : "…") + '</div><div class="small">' + esc(sk ? sk.note || ("this month") : "coaching, tools, books · /life fills it") + '</div></div></div>';
  // Income: clickable bars + year to date
  const months = (m.months || []).slice(-8), hi = Math.max(1, ...months.map(x => x.v));
  const yr = String(new Date().getFullYear()), ytd = (m.months || []).filter(x => (x.y || inferYear(m.months, x)) === yr).reduce((a,x) => a + x.v, 0);
  if (moMonth == null || moMonth >= months.length) moMonth = months.length - 1;
  const sel = months[moMonth], best = months.reduce((a,x) => x.v > a.v ? x : a, {v:0});
  $("mo-income").innerHTML = '<div class="lab"><span>Coming in · FOCUS invoices</span><span>' + yr + ' so far ' + eur(ytd) + ' · ≈ ' + eur(ytd*(1-TAX)) + ' net</span></div>' + (sel ? '<div class="focus-s">' + esc(sel.m) + ' · ' + eur(sel.v) + (sel === best ? " · best month" : "") + '</div><div class="small">≈ ' + eur(sel.v*(1-TAX)) + ' after URSSAF and income tax (28.5%) · ' + eur(sel.v*TAX) + ' to set aside</div>' : "") + '<div class="bars">' + months.map((x,i) => '<button class="bar1' + (i === moMonth ? " on" : "") + '" data-mo="' + i + '" style="height:' + Math.round(x.v/hi*100) + '%" aria-label="' + esc(x.m + " " + eur(x.v)) + '"></button>').join("") + '</div><div class="bl">' + months.map(x => '<span>' + esc(x.m.slice(0,1)) + '</span>').join("") + '</div><div class="small" style="margin-top:6px">Tap a bar. Updated from your invoice each month.</div>';
  // Where it goes
  $("mo-burn").textContent = eur(burn);
  const gap = ((m.burn || {}).parts || []).find(p => /not itemised/i.test(p.t));
  $("mo-parts").innerHTML = ((m.burn || {}).parts || []).filter(p => p !== gap).map(p => { const isSubs = p === subsPart(m);
    return '<details' + (isSubs ? ' id="mo-subs"' : '') + '><summary class="row"><span class="t">' + esc(p.t) + '<span>' + esc(isSubs ? "Keep or cut each one" : (p.items || []).map(i => i.t).slice(0,3).join(", ")) + '</span></span><span class="' + (/not itemised/i.test(p.t) ? "warn" : "") + '">' + esc(p.v) + ' ›</span></summary>' + (isSubs && (m.subRules || []).length ? '<div class="subrules">' + m.subRules.map(r => '<div>' + esc(r) + '</div>').join("") + '</div>' : "") +
      (p.items || []).map(i => { const id = slug(i.t), cut = !!cuts[id];
        return '<div class="row sub"><span class="t">' + esc(i.t) + (isSubs && num(i.v) ? '<span>' + eur(num(i.v)*12) + ' a year</span>' : "") + '</span><span class="rt">' + esc(i.v) + (isSubs && num(i.v) ? '<span class="kc"><button class="' + (cut ? "" : "sel") + '" data-keep="' + esc(id) + '">Keep</button><button class="' + (cut ? "sel cut" : "") + '" data-cut="' + esc(id) + '" data-cutname="' + esc(i.t) + '">Cut</button></span>' : "") + '</span></div>'; }).join("") + '</details>'; }).join("");
  if (gap) $("mo-parts").innerHTML += '<div class="small" style="padding-top:8px">The total includes ' + esc(gap.v) + ' not itemised yet: eating out, outings, the rest.</div>';
  const cutSum = (subsPart(m) ? subsPart(m).items : []).filter(i => cuts[slug(i.t)]).reduce((a,i) => a + num(i.v), 0);
  $("mo-toast").textContent = cutSum ? "Cutting saves " + eur(cutSum) + " a month, " + eur(cutSum*12) + " a year. Each cut is on your Admin list." : "";
  // Coming soon (planned costs)
  const soon = m.soon || [];
  $("mo-soon").hidden = !soon.length;
  $("mo-soon").innerHTML = '<div class="lab"><span>Coming soon</span><span>decided, priced, next 3 months</span></div>' + soon.map(x => '<div class="row"><span class="t">' + esc(x.t) + '<span>' + esc(x.when || "") + '</span></span><span>' + esc(x.v) + '</span></div>').join("");
  // Ways to save
  const sv = m.save || [];
  $("mo-save").hidden = !sv.length;
  const sl = m.saveLog || {}, mNow = todayIso().slice(0,7), MS = ["2026-11","2026-12","2027-01","2027-02","2027-03","2027-04"];
  const mName = MONTHS[Number(mNow.slice(5))-1];
  $("mo-save").innerHTML = '<div class="lab"><span>Ways to save</span><span>' + esc(m.saveTotal || "") + '</span></div>' + sv.map((x,i) => { const k = x.k || String(i), log = sl[k] || {}, kept = Object.keys(log).filter(mo => log[mo]).length, on = !!log[mNow];
    return '<div class="srow' + (x.done ? " sdone" : "") + '"><b>' + esc(x.v) + '<i>a month</i></b><span><span class="st">' + esc(x.t) + '</span>' + (x.how ? '<span class="how">' + esc(x.how) + '</span>' : "") +
      (x.done ? '<em class="tag">done once, saves every month ✓</em>' : '<span class="kept"><button class="kb' + (on ? " on" : "") + '" data-sl="' + esc(k) + '" data-mo2="' + mNow + '">' + (on ? "Kept it in " + esc(mName) + " ✓" : "Kept it in " + esc(mName) + "? · +10") + '</button>' + (kept ? '<span class="small">' + kept + (kept === 1 ? " month" : " months") + ' kept</span>' : "") + '</span>') + '</span></div>'; }).join("") + '<div class="small" style="margin-top:6px">At the end of each month, tap the habits you kept.</div>';
  // Die with Zero (27 Nov 2026, his idea; top of Money and made to look forward to, 29 Nov 2026)
  const dz = m.dwz || null;
  $("mo-dwz").hidden = !dz;
  if (dz){ const L = dz.for || [], nl = L.filter(x => x.s === "lived").length, nb = L.filter(x => x.s === "booked").length;
    $("mo-dwz").innerHTML = '<div class="lab"><span>Die with Zero</span><span>memory dividends</span></div><h2>Memories to spend on</h2><div class="dwzline">' + esc(dz.line || "") + '</div>' +
      '<div class="dwzstat"><span><b>' + L.length + '</b>on the list</span><span><b>' + nl + '</b>lived</span></div>' +
      L.map((x,i) => '<div class="dwzc' + (x.s === "lived" ? " lived" : "") + '"><div class="em">' + esc(x.e || "✨") + '</div><div><b>' + esc(x.t) + '</b><div class="w">' + esc(x.w || "pick a when") + '</div><div class="acts"><button class="' + (x.s === "lived" ? "on" : "") + '" data-dzl="' + i + '">' + (x.s === "lived" ? "Lived it ✓" : "Lived it · +200") + '</button></div></div></div>').join("") +
      '<div class="dwzadd"><input class="field" id="dz-new" placeholder="Add a memory: where, who, when" enterkeyhint="done"><button class="btn solid" id="dz-add">Add · +5</button></div>' + (dz.note ? '<div class="small" style="margin-top:8px">' + esc(dz.note) + '</div>' : ""); }
  // Things I'd love to do (29 Nov 2026, his ask: the someday list, own colour)
  const lv = m.love || null;
  $("mo-love").hidden = !lv;
  if (lv){ const L = lv.items || [], nd = L.filter(x => x.s === "done").length;
    $("mo-love").innerHTML = '<div class="lab"><span>Someday</span><span>the big ones</span></div><h2>Things I\'d love to do</h2>' + (lv.line ? '<div class="dwzline">' + esc(lv.line) + '</div>' : "") +
      '<div class="dwzstat"><span><b>' + L.length + '</b>on the list</span><span><b>' + nd + '</b>done</span></div>' +
      L.map((x,i) => '<div class="dwzc' + (x.s === "done" ? " lived" : "") + '"><div class="em">' + esc(x.e || "✨") + '</div><div><b>' + esc(x.t) + '</b><div class="w">' + esc(x.w || "someday") + '</div><div class="acts"><button class="' + (x.s === "done" ? "on" : "") + '" data-lvd="' + i + '">' + (x.s === "done" ? "Did it ✓" : "Did it · +200") + '</button></div></div></div>').join("") +
      '<div class="dwzadd"><input class="field" id="lv-new" placeholder="Something you\'d love to do one day" enterkeyhint="done"><button class="btn solid" id="lv-add">Add · +5</button></div>'; }
  renderStmt();
  // Big wants

}
function inferYear(list, x){ const i = list.indexOf(x), n = list.length, mi = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"]; let y = new Date().getFullYear(), last = mi.indexOf(list[n-1].m);
  for (let k = n-1; k > i; k--){ const a = mi.indexOf(list[k].m), b = mi.indexOf(list[k-1].m); if (b > a) y--; } return String(y); }
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,40);
document.addEventListener("click", e => {
  if (e.target.closest("#mo-subsJump")){ const d = $("mo-subs"); if (d){ d.open = true; d.scrollIntoView({behavior:"smooth", block:"start"}); } return; }
  const c = e.target.closest("[data-cut]");
  if (c){ const cuts = Object.assign({}, get("meta","subCuts") || {}), id = c.dataset.cut; if (cuts[id]) return;
    const aid = "cut-" + id; set("admin", aid, {t:"Cancel " + c.dataset.cutname.replace(/\s*\(.*\)$/,""), w:"Marked Cut in Money", state:"you", order:-Date.now()/1e9, date:"", src:"app"});
    cuts[id] = aid; set("meta","subCuts", cuts); xpTick("cut-" + id, true, {key:"cut", label:"Cut " + c.dataset.cutname.replace(/\s*\(.*\)$/,""), xp:10}, c); return; }
  const k = e.target.closest("[data-keep]");
  if (k){ const cuts = Object.assign({}, get("meta","subCuts") || {}), id = k.dataset.keep; if (!cuts[id]) return; del("admin", cuts[id]); delete cuts[id]; set("meta","subCuts", cuts); xpTick("cut-" + id, false); $("mo-toast").textContent = ""; return; }
  const b = e.target.closest("[data-mo]"); if (b){ moMonth = Number(b.dataset.mo); render(); }
});

/* ---------- Die with Zero actions ---------- */
function dzSave(L){ const m = get("meta","money") || {}; update("meta","money",{dwz:Object.assign({}, m.dwz || {}, {for:L})}); }
const DZ_EM = [["morocco|marrakech","🐪"],["bernab|madrid|football|match","⚽"],["watch|geneva|rolex|patek","⌚"],["ski|snow|alps","🏔️"],["beach|sea|island|surf","🏝️"],["japan|tokyo","🗾"],["concert|festival|music","🎶"],["mum|family|rafiq","❤️"]];
document.addEventListener("click", e => {
  const b = e.target.closest("[data-dzl]"); if (b){ const L = (((get("meta","money") || {}).dwz || {}).for || []).map(x => Object.assign({}, x)), i = Number(b.dataset.dzl), x = L[i]; if (!x) return;
    const on = x.s !== "lived"; x.s = on ? "lived" : "dream"; xpTick("dzl-" + slug(x.t), on, {key:"dwz", label:"Lived: " + x.t, xp:200}, b);
    dzSave(L); return; }
  if (e.target.closest("#dz-add")){ const t = $("dz-new").value.trim(); if (!t) return; const L = (((get("meta","money") || {}).dwz || {}).for || []).slice(), em = (DZ_EM.find(([r]) => new RegExp(r,"i").test(t)) || [0,"✨"])[1];
    L.push({t, w:"", e:em, s:"dream", at:todayIso()}); dzSave(L); xpTick("dza-" + slug(t), true, {key:"dwz", label:"New memory: " + t.slice(0,30), xp:5}, e.target); $("dz-new").value = ""; return; }
});

/* ---------- Things I'd love to do actions ---------- */
function lvSave(L){ const m = get("meta","money") || {}; update("meta","money",{love:Object.assign({}, m.love || {}, {items:L})}); }
document.addEventListener("click", e => {
  const b = e.target.closest("[data-lvd]"); if (b){ const L = (((get("meta","money") || {}).love || {}).items || []).map(x => Object.assign({}, x)), x = L[Number(b.dataset.lvd)]; if (!x) return;
    const on = x.s !== "done"; x.s = on ? "done" : "someday"; xpTick("lvd-" + slug(x.t), on, {key:"love", label:"Did it: " + x.t, xp:200}, b); lvSave(L); return; }
  if (e.target.closest("#lv-add")){ const t = $("lv-new").value.trim(); if (!t) return; const L = (((get("meta","money") || {}).love || {}).items || []).slice(), em = (DZ_EM.find(([r]) => new RegExp(r,"i").test(t)) || [0,"🌱"])[1];
    L.push({t, w:"", e:em, s:"someday", at:todayIso()}); lvSave(L); xpTick("lva-" + slug(t), true, {key:"love", label:"New someday: " + t.slice(0,30), xp:5}, e.target); $("lv-new").value = ""; return; }
});

/* ---------- People who inspire me (29 Nov 2026, his ask: bottom of People, a face and why) ---------- */
function renderInspire(){ const L = ((get("meta","inspire") || {}).list) || [];
  $("pe-insp").innerHTML = '<div class="lab"><span>People who inspire me</span><span>' + L.length + '</span></div><div class="icards">' + L.map(x => { const ini = esc(String(x.n).split(" ").map(w => w[0]).join("").slice(0,2));
    return '<div class="ic ic-' + esc(x.tier || "gold") + '"><div class="ich"><b>' + esc(x.short || x.n) + '</b><span>' + esc(x.flag || "") + '</span></div><div class="ict">' + esc(x.kind || "Inspiration") + '</div>' +
      '<div class="icp">' + (x.img ? '<img src="' + esc(x.img) + '"' + (x.fp ? ' style="object-position:' + esc(x.fp) + '"' : "") + ' alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : "") + '<span>' + ini + '</span></div>' +
      '<div class="icm"><b>' + esc(x.move || "Why") + '</b><span>' + esc(x.sig || x.why || "") + '</span></div>' +
      ((x.traits || []).length ? '<div class="ictr">' + x.traits.map(t => '<span>' + esc(t) + '</span>').join("") + '</div>' : "") + '</div>'; }).join("") + '</div>' +
    '<details style="margin-top:10px"><summary class="lab" style="margin:0"><span>Add someone</span><span>▾</span></summary><form class="g" id="insp-form" autocomplete="off" style="margin-top:10px"><input class="field" id="insp-n" placeholder="Name" aria-label="Name"><input class="field" id="insp-why" placeholder="Why they inspire you" aria-label="Why"><button class="btn solid" type="submit">Add</button></form><div class="small" id="insp-toast" style="margin-top:6px">Photo and description come from Wikipedia when there is a page.</div></details>'; }
document.addEventListener("submit", async e => { if (e.target.id !== "insp-form") return; e.preventDefault(); const n = $("insp-n").value.trim(); if (!n) return; const why = $("insp-why").value.trim();
  $("insp-toast").textContent = "Making the card…"; let img = "", kind = "", name = n;
  try { const r = await fetch("https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(n.replace(/ /g,"_"))); if (r.ok){ const d = await r.json(); if (d.type !== "disambiguation"){ img = (d.originalimage || d.thumbnail || {}).source || ""; kind = d.description || ""; name = d.title || n; } } } catch(err){}
  const L = (((get("meta","inspire") || {}).list) || []).slice(); L.push({n:name, short:name, why, sig:why, move:"Why they inspire me", kind:kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "Inspiration", img, tier:"gold", at:todayIso()}); set("meta","inspire",{list:L}); });

/* ---------- Cookie jar (29 Nov 2026, his ask from Goggins' Can't Hurt Me: open it, see every win) ---------- */
const CJ_TAG = {work:"Work", life:"Life", body:"Body", money:"Money", love:"Heart"};
function cjList(){ return ((get("meta","cookies") || {}).list) || []; }
function renderJar(){ const n = cjList().length; if ($("cj-count")) $("cj-count").textContent = n + (n === 1 ? " cookie" : " cookies") + " inside · tap to open"; }
let cjOrder = [], cjI = 0;
function cjShow(){ const L = cjList(); if (!L.length){ $("cj-card").innerHTML = '<b>The jar is empty. Add your first win.</b>'; return; }
  if (cjI >= cjOrder.length){ cjOrder = L.map((_,i) => i).sort(() => Math.random() - .5); cjI = 0; }
  const x = L[cjOrder[cjI++]] || L[0], c = $("cj-card");
  c.innerHTML = '<span class="cjtag">🍪 ' + esc(CJ_TAG[x.a] || "Win") + (x.d ? " · " + esc(x.d) : "") + '</span><b>' + esc(x.t) + '</b>' + (x.n ? '<span class="small">' + esc(x.n) + '</span>' : "");
  c.classList.remove("in"); void c.offsetWidth; c.classList.add("in"); }
function cjBurst(){ const b = $("cj-burst"); b.innerHTML = Array.from({length:9}, (_,i) => '<i style="--dx:' + Math.round((Math.random()-.5)*260) + 'px;--dy:' + Math.round(-90 - Math.random()*170) + 'px;--r:' + Math.round(Math.random()*540) + 'deg;animation-delay:' + (i*40) + 'ms">🍪</i>').join(""); }
function cjRenderAll(){ const L = cjList(), groups = Object.keys(CJ_TAG).map(k => [k, L.filter(x => x.a === k)]).filter(([,g]) => g.length);
  $("cj-list").innerHTML = '<div class="lab"><span>Every cookie</span><span>' + L.length + '</span></div>' + groups.map(([k,g]) => '<div class="cjg"><b>' + CJ_TAG[k] + '</b>' + g.map(x => '<div class="row"><span class="t">' + esc(x.t) + (x.n ? '<span>' + esc(x.n) + '</span>' : "") + '</span><span class="small">' + esc(x.d || "") + '</span></div>').join("") + '</div>').join("") +
    '<form class="g" id="cj-form" autocomplete="off" style="margin-top:12px"><input class="field" id="cj-t" placeholder="A win worth keeping" aria-label="New cookie"><select class="field" id="cj-a" aria-label="Area" style="max-width:110px">' + Object.entries(CJ_TAG).map(([k,v]) => '<option value="' + k + '">' + v + '</option>').join("") + '</select><button class="btn solid" type="submit">Add · +5</button></form>'; }
$("cj-open").addEventListener("click", () => { const ov = $("cjov"); ov.hidden = false; $("cj-list").hidden = true; $("cj-stage").hidden = false; ov.classList.remove("open"); $("cj-card").classList.remove("in"); $("cj-card").innerHTML = ""; void ov.offsetWidth; ov.classList.add("open"); cjBurst(); cjOrder = []; cjI = 0; setTimeout(cjShow, 750); track("tap","cookiejar.open"); });
$("cj-next").addEventListener("click", () => { cjBurst(); cjShow(); });
$("cj-all").addEventListener("click", () => { cjRenderAll(); $("cj-stage").hidden = true; $("cj-list").hidden = false; });
$("cj-x").addEventListener("click", () => { $("cjov").hidden = true; });
document.addEventListener("submit", e => { if (e.target.id !== "cj-form") return; e.preventDefault(); const t = $("cj-t").value.trim(); if (!t) return;
  const L = cjList().slice(); L.unshift({t, a:$("cj-a").value, d:fmt(todayIso()), at:nowIso()}); set("meta","cookies",{list:L}); xpTick("cj-" + slug(t), true, {key:"cookie", label:"Cookie: " + t.slice(0,30), xp:5}, e.target.querySelector("button")); cjRenderAll(); renderJar(); });

/* ---------- Monthly Wrapped (29 Nov 2026, his ask: Spotify Wrapped for the month, ready on the 1st) ---------- */
function wrapNow(){ const d = new Date(); d.setDate(1); d.setMonth(d.getMonth()-1); const id = localIso(d).slice(0,7), w = get("wrapped", id); return w && (w.slides || []).length ? Object.assign({id}, w) : null; }
function renderWrapBanner(){ const w = wrapNow(), el = $("home-wrapped"); if (!el) return; const day = new Date().getDate();
  if (!w || (w.seen && day > 7)){ el.hidden = true; return; }
  el.hidden = false; el.className = "panel wrapban" + (w.seen ? " seen" : "");
  el.innerHTML = w.seen ? '<span class="small">Wrapped</span><b>Watch your ' + esc(w.month) + ' again ›</b>' : '<span class="small" style="color:inherit;opacity:.8">🎁 Just landed</span><b>Your ' + esc(w.month) + ' Wrapped is ready</b><span style="font-size:13px">' + (w.slides.length) + ' slides · tap to open</span>'; }
let wrI = 0, wrD = null;
function wrShow(){ const sl = wrD.slides[wrI]; $("wrapov").className = "wrapov " + (sl.bg || "wg" + (wrI % 6 + 1));
  $("wr-bars").innerHTML = wrD.slides.map((_,i) => '<i class="' + (i <= wrI ? "on" : "") + '"></i>').join("");
  $("wr-slide").innerHTML = '<div class="k">' + esc(sl.kick || "") + '</div>' + (sl.big ? '<div class="big">' + esc(sl.big) + '</div>' : "") + (sl.sub ? '<div class="sub">' + esc(sl.sub) + '</div>' : "") + ((sl.items || []).length ? '<ol>' + sl.items.map(x => '<li>' + esc(x.t) + (x.v ? '<span>' + esc(x.v) + '</span>' : "") + '</li>').join("") + '</ol>' : "");
  const n = $("wr-slide"); n.style.animation = "none"; void n.offsetWidth; n.style.animation = ""; }
function wrClose(){ $("wrapov").hidden = true; if (wrD && !wrD.seen) update("wrapped", wrD.id, {seen:true, seenAt:nowIso()}); }
$("home-wrapped").addEventListener("click", () => { wrD = wrapNow(); if (!wrD) return; wrI = 0; $("wrapov").hidden = false; wrShow(); track("tap","wrapped.open"); });
$("wr-x").addEventListener("click", e => { e.stopPropagation(); wrClose(); });
$("wrapov").addEventListener("click", e => { if (!wrD) return; const back = e.clientX < innerWidth/3; if (back){ if (wrI > 0){ wrI--; wrShow(); } return; } if (wrI < wrD.slides.length - 1){ wrI++; wrShow(); } else wrClose(); });

/* ---------- One Malmasson question a week (27 Nov 2026, his pick) ---------- */
const qslug = q => slug(q).slice(0,40);
function weekQ(){ const qs = (get("meta","think") || {}).malQ || []; if (!qs.length) return null; const mon = mondayIso();
  const thisWk = all("answers").find(a => a.week === mon); if (thisWk) return {q:thisWk.q, ans:thisWk};
  const open = qs.filter(x => !get("answers", qslug(x.q))); if (!open.length) return null;
  const wk = Math.floor(new Date(mon + "T12:00:00").getTime() / (7*86400000)); return {q:open[wk % open.length].q, from:open[wk % open.length].when}; }
/* Open all week (30 Nov 2026, his ask: "have it open for the whole week, answer it as many times as I want, so I go deeper"). Every take is kept; each new one is asked from one layer down. On Friday /life boils the takes into one line (ans.keep) that goes into the next Malmasson session. */
const DEEPER = ["A few honest lines. First thought is fine.", "Why does that matter to you?", "What's underneath that?", "Where did you learn to see it that way?", "What would you do differently if it were fully true?", "What are you not saying yet?", "If you had to keep one line from all this, what is it?"];
const takesOf = a => a ? (a.takes && a.takes.length ? a.takes : [{a:a.a, at:a.at}]) : [];
function qBlock(wq, compact){ const tk = takesOf(wq.ans), n = tk.length, last = tk[n-1];
  const keep = wq.ans && wq.ans.keep ? '<div class="wqkeep"><span class="ok">Your line this week</span><p>' + esc(wq.ans.keep) + '</p></div>' : "";
  const thread = n ? (compact ? '<div class="small">Your last take · ' + esc(fmt(last.at)) + '</div><p class="wqa">' + esc(last.a) + '</p>'
    : '<div class="wqthread">' + tk.map((t,i) => '<div class="wqt"><span class="d">' + (i+1) + '</span><div><p>' + esc(t.a) + '</p><span class="small">' + esc(fmt(t.at)) + '</span></div></div>').join("") + '</div>') : "";
  const depth = '<div class="wqdepth">' + [...Array(Math.max(n+1, 4))].map((_,i) => '<i class="' + (i < n ? "on" : i === n ? "now" : "") + '"></i>').join("") + '<span class="small">' + (n ? n + (n === 1 ? " take" : " takes") + " · go one layer deeper" : "open all week") + '</span></div>';
  return '<div class="wq"><div class="serif wqq">' + esc(wq.q) + '</div>' + depth + keep + thread +
    '<div class="wqask">' + esc(DEEPER[Math.min(n, DEEPER.length-1)]) + '</div><textarea class="field" data-wqa rows="3" placeholder="' + (n ? "Go deeper than last time" : "Any day this week") + '"></textarea><button class="btn solid" data-wqsave="' + esc(wq.q) + '" style="width:100%;margin-top:8px">' + (n ? "Add take " + (n+1) + " · +5" : "Save answer · +10") + '</button>' +
    (wq.from && !n ? '<div class="small" style="margin-top:6px">From Malmasson, ' + esc(wq.from) + '</div>' : '<div class="small" style="margin-top:6px">Open until Sunday. Friday\'s check-in turns your takes into one line for Malmasson.</div>') + '</div>'; }
document.addEventListener("click", e => { const b = e.target.closest("[data-wqsave]"); if (!b) return; const ta = b.parentElement.querySelector("[data-wqa]"), a = (ta && ta.value || "").trim(); if (!a) return;
  const q = b.dataset.wqsave, id = qslug(q), cur = get("answers", id), tk = takesOf(cur).concat([{a, at:nowIso()}]), n = tk.length, xp = n === 1 ? 10 : 5;
  set("answers", id, Object.assign({}, cur || {}, {q, a, at:nowIso(), week:(cur && cur.week) || mondayIso(), takes:tk}));
  set("wins", n === 1 ? "ans-" + id : "ans-" + id + "-" + n, {key:"answer", label:(n === 1 ? "Answered: " : "Went deeper (" + n + "): ") + q.slice(0,40), xp, date:todayIso(), at:nowIso(), synced:false}); pop(xp, b); });

/* ---------- Think ---------- */
let openTheme = null, linkNote = null, openObs = null, thinkObsOpen = false;
document.addEventListener("toggle", e => { if (e.target.closest && e.target.closest("#think-obs")) thinkObsOpen = e.target.open; }, true);
let justSaved = null, justFiled = null;
function renderThink(){
  renderJar();
  const tTitle0 = id => ((all("threads").find(t => t.id === id) || {}).title || id);
  const meta = get("meta","think") || {}, threads = all("threads"), thoughts = all("thoughts");
  const liveT = threads.filter(t => t.state !== "landed" && t.state !== "letgo").sort((a,b) => (a.order||0) - (b.order||0));
  const count = t => thoughts.filter(x => x.thread === t.id).length + (Number(t.base)||0);
  // Malmasson card
  const mal = meta.malmasson || {}, wq = weekQ(), nAns = all("answers").length;
  $("think-mal").hidden = !wq;
  $("think-mal").innerHTML = wq ? '<div class="lab"><span>This week\'s question</span><span>' + nAns + ' answered</span></div>' + qBlock(wq) : "";
    ['finished','loose'].filter(k => mal[k]).map(k => '<div class="msg"><div class="small">' + (k === "finished" ? "Ready to send" : "Fill in yourself") + '</div><p>' + esc(mal[k]) + '</p><button class="btn sm" data-copy="' + k + '">Copy</button></div>').join("") + '</details>';
  // At a glance (27 Nov 2026, his ask: Think was too wordy to glance at)
  const obs = meta.observations || [];
  const odKey = String(meta.obsDate || "").replace(/\W/g,""), nxI = obs.findIndex(o => o.kind === "next"), nx = obs[nxI], bn = obs.find(o => o.kind === "bottleneck");
  const nxGot = nx && !!get("wins", "obs-" + odKey + "-" + nxI), age = meta.nextSet ? Math.max(0, Math.round((new Date(todayIso() + "T12:00:00") - new Date(meta.nextSet + "T12:00:00"))/86400000)) : null;
  const gl = [["Working on", meta.working || home().seasonGoal || ""], ["Bottleneck", bn ? (bn.s || bn.step) + (bn.m ? " · " + liveTxt(bn.m) : "") : ""]].filter(x => x[1]);
  $("think-glance").hidden = !gl.length && !nx;
  $("think-basis").textContent = meta.obsDate ? "Claude's read · " + meta.obsDate : "";
  $("think-glance").innerHTML = '<div class="small" style="margin:-4px 0 10px">Read from your notes, wins and logs this week. Refreshed Wednesday and Friday.</div>' + gl.map(x => '<div class="gl"><span class="ok">' + x[0] + '</span><span>' + esc(x[1]) + '</span></div>').join("") +
    (nx ? '<button class="gl glnext' + (nxGot ? " done" : "") + '" data-obsstep="' + nxI + '"><span class="ok">Next move</span><span>' + esc(nx.step || nx.s || nx.t) + '<small>' + (nxGot ? "Done ✓ · a new one comes with the next sync" : age == null ? "tap when done · +10" : "set " + (age === 0 ? "today" : age === 1 ? "yesterday" : age + " days ago") + " · tap when done · +10") + '</small></span><span class="c">' + (nxGot ? "✓" : "") + '</span></button>' : "");
  // Observations (the detail, folded)
  $("think-obs").hidden = !obs.length;
  const od = meta.obsDate || "", wins = all("wins");
  $("think-obs").innerHTML = '<details' + (thinkObsOpen ? " open" : "") + '><summary class="lab" style="margin:0"><span>Why Claude thinks this</span></summary><div style="margin-top:8px">' + obs.map((o,i) => { const wid = "obs-" + od.replace(/\W/g,"") + "-" + i, on = openObs === i, got = !!get("wins", wid);
    return '<div class="obs ' + esc(o.kind || "") + (on ? " open" : "") + '"><button class="obshd" data-obs="' + i + '"><span class="ok">' + esc(({bottleneck:"Bottleneck", pattern:"Pattern", next:"Next move"})[o.kind] || "Note") + '</span><span>' + esc(o.t) + '</span><span class="chev">' + (on ? "−" : "+") + '</span></button>' +
      (on ? '<div class="obsx">' + (o.why ? '<div class="small"><b>Where I saw it</b> · ' + esc(o.why) + '</div>' : "") + (o.step ? '<button class="obsstep' + (got ? " done" : "") + '" data-obsstep="' + i + '"><span class="c">' + (got ? "✓" : "") + '</span><span>' + esc(o.step) + '</span><span class="xp">+10</span></button>' : "") + '</div>' : "") + '</div>'; }).join("") + '</div></details>';
  // Web
  const W = 330, H = 300, cx = W/2, cy = H/2, R = 112, n = liveT.length || 1;
  const pos = {}; liveT.forEach((t,i) => { const a = -Math.PI/2 + i/n*2*Math.PI; pos[t.id] = {x: cx + R*Math.cos(a), y: cy + R*Math.sin(a)}; });
  const seen = new Set(), edges = []; liveT.forEach(t => (t.links || []).forEach(l => { const k = [t.id,l].sort().join("|"); if (pos[l] && !seen.has(k)){ seen.add(k); edges.push([t.id,l]); } }));
  const hot = new Set(obs.flatMap(o => o.themes || []));
  $("think-web").innerHTML = '<svg viewBox="-10 -20 ' + (W+20) + ' ' + (H+36) + '" width="100%" class="web" role="img" aria-label="Your themes and how they connect">' +
    liveT.map(t => '<line x1="' + cx + '" y1="' + cy + '" x2="' + pos[t.id].x.toFixed(1) + '" y2="' + pos[t.id].y.toFixed(1) + '" class="spoke"/>').join("") +
    edges.map(([a,b]) => '<line x1="' + pos[a].x.toFixed(1) + '" y1="' + pos[a].y.toFixed(1) + '" x2="' + pos[b].x.toFixed(1) + '" y2="' + pos[b].y.toFixed(1) + '" class="link"/>').join("") +
    '<circle cx="' + cx + '" cy="' + cy + '" r="40" class="mehalo"/><circle cx="' + cx + '" cy="' + cy + '" r="26" class="me"/><text x="' + cx + '" y="' + (cy+5) + '" class="metx">You</text>' +
    liveT.map(t => { const c = count(t), r = 9 + Math.min(14, c*1.6), p2 = pos[t.id], lx = p2.x, ly = p2.y + (p2.y < cy ? -r - 7 : r + 15);
      return '<g class="node' + (openTheme === t.id ? " on" : "") + (hot.has(t.id) ? " hot" : "") + (justFiled === t.id ? " fed" : "") + '" data-theme="' + esc(t.id) + '" style="--d:' + (-(liveT.indexOf(t) * 0.83) % 6).toFixed(2) + 's"><circle cx="' + p2.x.toFixed(1) + '" cy="' + p2.y.toFixed(1) + '" r="' + r.toFixed(1) + '"/><text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '">' + esc(t.title.length > 16 ? t.title.slice(0,15) + "…" : t.title) + '</text></g>'; }).join("") + '</svg>';
  const ot = liveT.find(t => t.id === openTheme);
  $("think-open").innerHTML = '<div class="small" style="text-align:center">Bigger = more notes. Orange = a bottleneck sits there. Tap a theme to read it.</div>';
  $("tsheet").hidden = !ot;
  if (ot){ const lk = (ot.links || []).map(l => (threads.find(x => x.id === l) || {}).title || l);
    $("tsheet-body").innerHTML = '<div class="serif" style="font-size:26px;line-height:1.15;margin-bottom:6px">' + esc(ot.title) + '</div>' + (ot.q ? '<div class="small" style="margin-bottom:14px">' + esc(ot.q) + '</div>' : "") +
      '<div class="tread">' + esc(ot.read || "No read yet. It comes with Saturday's /life.") + '</div>' + (lk.length ? '<div class="small" style="margin-top:12px">Connected to ' + esc(lk.join(", ")) + '</div>' : ""); }
  // Receipt (30 Nov 2026, his note: "I can't trust it to store"). Every note shows where it is: safe in the cloud, or kept on the phone until signal.
  const mine = thoughts.filter(x => x.t).sort((a,b) => String(b.at).localeCompare(String(a.at))), waiting = new Set(queue.filter(q => q.col === "thoughts").map(q => q.id));
  $("think-kept").textContent = mine.length ? mine.length + " kept" : "";
  $("think-receipt").innerHTML = mine.slice(0,3).map(x => { const w = waiting.has(x.id);
    return '<div class="rcpt' + (x.id === justSaved ? " new" : "") + '"><span class="st ' + (w ? "wait" : "ok") + '">' + (w ? "On this phone · sends when online" : "✓ Safe") + '</span><p>' + linkT(x.t) + '</p>' + fileHtml(x) + '<span class="small">' + esc(fmt(x.at)) + ' · ' + (x.thread && x.thread !== "mood" ? "in " + esc(tTitle0(x.thread)) : "Claude files it Wednesday or Friday") + '</span></div>'; }).join("") +
    (mine.length > 3 ? '<div class="small" style="margin-top:8px">All ' + mine.length + ' notes live in your web below. Nothing is ever deleted.</div>' : "");
  // Loose notes: link by tapping a theme chip
  const tTitle = id => (threads.find(t => t.id === id) || {}).title || id;
  const sorted = thoughts.filter(x => x.filedBy === "claude" && !x.ok && x.thread && x.thread !== "mood").sort((a,b) => String(b.at).localeCompare(String(a.at)));
  const loose = thoughts.filter(x => !x.thread).sort((a,b) => String(b.at).localeCompare(String(a.at)));
  $("think-looseWrap").hidden = !(loose.length || sorted.length);
  $("think-loose").innerHTML = sorted.map(x => '<div class="note">' + esc(x.t) + '<span>' + esc(fmt(x.at)) + '</span><div class="filed">→ <b>' + esc(tTitle(x.thread)) + '</b>' + (x.why ? ' · ' + esc(x.why) : "") + '</div><div class="chips" style="margin-top:6px"><button class="chip sm" data-nok="' + esc(x.id) + '">Right ✓</button><button class="chip sm" data-nundo="' + esc(x.id) + '">Undo</button></div></div>').join("") +
    loose.map(x => '<div class="note">' + esc(x.t) + '<span>' + esc(fmt(x.at)) + '</span><div class="small" style="margin-top:4px">Not sorted yet. Pick a theme, or /life sorts it on Saturday.</div><div class="chips scroll" style="margin-top:6px">' + liveT.map(t => '<button class="chip sm" data-file="' + esc(x.id) + '" data-to="' + esc(t.id) + '">' + esc(t.title) + '</button>').join("") + '</div></div>').join("");
}
$("think-save").addEventListener("click", () => { if (capture($("think-text").value, $("think-toast"))) $("think-text").value = ""; });
$("think-text").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey){ e.preventDefault(); $("think-save").click(); } });
document.addEventListener("click", e => {
  const sb2 = e.target.closest("[data-sl]"); if (sb2){ const m = get("meta","money") || {}, log = Object.assign({}, m.saveLog || {}), k = sb2.dataset.sl, row = Object.assign({}, log[k] || {}); row[sb2.dataset.mo2] = !row[sb2.dataset.mo2]; log[k] = row; update("meta","money",{saveLog:log}); const sv = (m.save || []).find((x,i) => (x.k || String(i)) === k) || {}; xpTick("save-" + k + "-" + sb2.dataset.mo2, !!row[sb2.dataset.mo2], {key:"saved", label:"Kept a saving · " + String(sv.t || k).slice(0,30), xp:10}, sb2); return; }
  const pb = e.target.closest("[data-pot]"); if (pb){ const m = get("meta","money") || {}, pots = Object.assign({}, m.pots2 || {}); pots[pb.dataset.pot] = Math.max(0, (pots[pb.dataset.pot] || 0) + Number(pb.dataset.amt)); update("meta","money",{pots2:pots}); return; }
  const g = e.target.closest("[data-theme]"); if (g){ openTheme = openTheme === g.dataset.theme ? null : g.dataset.theme; render(); return; }
  const f = e.target.closest("[data-file]"); if (f){ justFiled = f.dataset.to; setTimeout(() => { justFiled = null; render(); }, 1400); update("thoughts", f.dataset.file, {thread:f.dataset.to, filedBy:"you"}); return; }
  const ob = e.target.closest("[data-obs]"); if (ob){ const i = Number(ob.dataset.obs); openObs = openObs === i ? null : i; render(); return; }
  const os = e.target.closest("[data-obsstep]"); if (os){ const meta = get("meta","think") || {}, i = Number(os.dataset.obsstep), o = (meta.observations || [])[i]; if (!o) return; const wid = "obs-" + String(meta.obsDate || "").replace(/\W/g,"") + "-" + i;
    if (get("wins", wid)) del("wins", wid); else { set("wins", wid, {key:"step", label:"Step · " + o.step, xp:10, date:todayIso(), at:nowIso(), synced:false}); pop(10, os); } return; }
  const nk = e.target.closest("[data-nok]"); if (nk){ update("thoughts", nk.dataset.nok, {ok:true}); return; }
  const nu = e.target.closest("[data-nundo]"); if (nu){ update("thoughts", nu.dataset.nundo, {thread:"", filedBy:"", why:""}); return; }
  if (e.target.id === "tsheet" || e.target.id === "tsheet-done"){ openTheme = null; render(); return; }
  const c = e.target.closest("[data-copy]"); if (c){ const mal = (get("meta","think") || {}).malmasson || {}; const txt = mal[c.dataset.copy] || ""; (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => { c.textContent = "Copied ✓"; }).catch(() => { c.textContent = "Hold the text to copy"; }); }
});

/* ---------- People ---------- */
const openGifts = () => all("giftIdeas").filter(g => !g.given && !g.bought).sort((a,b) => String(b.at).localeCompare(String(a.at)));
function giftRow(g){
  const done = g.given || g.bought;
  return '<div class="row"' + (done ? ' style="opacity:.55"' : '') + '><span class="t"><b style="font-weight:500">' + esc(g.who) + '</b> · ' + esc(g.t) + '<span>' + (done ? "done " + esc(fmt(g.boughtAt || g.givenAt || g.at)) : "saved " + esc(fmt(g.at))) + '</span></span><span style="display:flex;align-items:center;gap:2px">' + (done ? "" : '<button class="btn solid sm" data-buy="' + esc(g.id) + '">Bought +20</button>') + '<button class="x" data-gdel="' + esc(g.id) + '" aria-label="Delete idea for ' + esc(g.who) + '">×</button></span></div>';
}
function people(){
  const m = new Map(), P = get("meta","people") || {};
  const hid = new Set((P.hidden || []).map(x => String(x).toLowerCase()));
  (P.people || []).forEach(p => { if (!hid.has(p.name.toLowerCase())) m.set(p.name.toLowerCase(), Object.assign({}, p)); });
  all("birthdays").forEach(a => { if (!m.has(a.name.toLowerCase()) && !hid.has(a.name.toLowerCase())) m.set(a.name.toLowerCase(), {name:a.name, m:a.m, d:a.d, fresh:!a.synced}); });
  const t = new Date(); t.setHours(0,0,0,0);
  return [...m.values()].map(p => { let n = new Date(t.getFullYear(), p.m-1, p.d); if (n < t) n = new Date(t.getFullYear()+1, p.m-1, p.d); return Object.assign(p, {next:n, days:Math.round((n - t)/86400000)}); }).sort((a,b) => a.days - b.days);
}
const inText = n => n === 0 ? "Today" : n === 1 ? "Tomorrow" : "in " + n + " days";
const inShort = n => n === 0 ? "Today" : n === 1 ? "Tmrw" : n < 7 ? new Date(Date.now() + n*86400000).toLocaleDateString("en-GB",{weekday:"short"}) : n + " days";
/* ---------- Out there: events picked by /life (27 Nov 2026, his ask: "click and sign up") ---------- */
const evDay = iso => new Date(iso).toLocaleDateString("en-GB",{weekday:"short", day:"numeric", month:"short"}) + ", " + new Date(iso).toLocaleTimeString("en-GB",{hour:"2-digit", minute:"2-digit"});
const evLive = () => { const now = Date.now() - 2*3600000; return all("events").filter(e => e.start && !e.no && new Date(e.start).getTime() > now).sort((a,b) => String(a.start).localeCompare(String(b.start))); };
function renderEvents(){ const ev = evLive();
  $("pe-events").innerHTML = '<div class="lab"><span>Out there · next 7 days</span><span>' + ev.length + '</span></div>' + (ev.map(e => '<div class="evrow' + (e.going ? " going" : "") + '"><div class="t"><b>' + (e.best ? "★ " : "") + esc(e.t) + '</b><span>' + esc(evDay(e.start)) + (e.where ? " · " + esc(e.where) : "") + (e.price ? " · " + esc(e.price) : "") + '</span>' + (e.why ? '<span class="why">' + esc(e.why) + '</span>' : "") + '</div><div class="evbtns">' + (e.url ? '<a class="btn solid sm" href="' + esc(e.url) + '" target="_blank" rel="noopener">Sign up ↗</a>' : "") + '<a class="btn sm' + (e.going ? " on" : "") + '" href="' + esc(gcal(e)) + '" target="_blank" rel="noopener" data-going="' + esc(e.id) + '">' + (e.going ? "✓ In calendar" : "+ Calendar") + '</a><button class="x" data-evno="' + esc(e.id) + '" aria-label="Not for me: ' + esc(e.t) + '">×</button></div></div>').join("") || '<div class="empty">Saturday\'s /life drops the week\'s picks here.</div>'); }
// Add to calendar = a prefilled Google Calendar event (2 h), one tap to save it there (27 Nov 2026, his ask)
const gutc = d => d.toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");
function gcal(e){ const a = new Date(e.start), b = new Date(a.getTime() + 2*3600000);
  return "https://calendar.google.com/calendar/render?action=TEMPLATE&text=" + encodeURIComponent("🎯 " + e.t) + "&dates=" + gutc(a) + "/" + gutc(b) + "&location=" + encodeURIComponent(e.where || "") + "&details=" + encodeURIComponent((e.why || "") + (e.url ? "\n" + e.url : "")); }
document.addEventListener("click", e => { const g = e.target.closest("[data-going]"); if (g){ update("events", g.dataset.going, {going:true}); return; }
  const n = e.target.closest("[data-evno]"); if (!n) return; const id = n.dataset.evno; update("events", id, {no:true}); toast($("pe-evToast"), "Gone. /life learns from it.", () => update("events", id, {no:false})); });
function renderPeople(){
  renderEvents();
  renderInspire();
  const ps = people();
  { const n0 = ps[0], bd = $("pe-bday"); $("pe-bnext").textContent = n0 ? "Next: " + n0.name + " · " + inText(n0.days).toLowerCase() : "";
    if (!bd.dataset.init){ bd.dataset.init = 1; bd.open = localStorage.getItem("lo-bday") !== "0"; bd.addEventListener("toggle", () => localStorage.setItem("lo-bday", bd.open ? "1" : "0")); } }
  $("pe-next").innerHTML = ps.slice(0,5).map(p => { const ideas = openGifts().filter(g => g.who.toLowerCase() === p.name.toLowerCase());
    return '<div class="row"><span class="t">' + esc(p.name) + '<span>birthday' + (ideas.length ? " · idea: " + esc(ideas[0].t) : p.days <= 14 ? " · a message or a gift?" : "") + '</span></span><span class="' + (p.days <= 7 ? "warn" : "small") + '">' + esc(p.days < 7 ? inShort(p.days) + " " + p.next.getDate() : p.next.getDate() + " " + MONTHS[p.next.getMonth()].slice(0,3)) + '</span></div>'; }).join("") || '<div class="empty">Birthdays show here after the first sync.</div>';
  const lastCall = all("wins").filter(w => w.key === "call" || w.key === "text" || w.key === "family").sort((a,c) => String(c.at).localeCompare(String(a.at)))[0];
  $("pe-callLast").textContent = lastCall ? "last one logged " + fmt(lastCall.date) : "nothing logged yet";
  const open = openGifts(), done = all("giftIdeas").filter(g => g.given || g.bought).sort((a,b) => String(b.boughtAt || b.givenAt || "").localeCompare(String(a.boughtAt || a.givenAt || ""))).slice(0,6);
  $("gifts-openLab").textContent = "Gifts to get · " + open.length;
  $("gifts-open").innerHTML = open.map(giftRow).join("") || '<div class="empty">Nothing to get right now.</div>';
  $("gifts-done").innerHTML = done.map(giftRow).join("");
  $("gifts-doneWrap").hidden = !done.length;
  $("gifts-names").innerHTML = ps.map(p => '<option value="' + esc(p.name) + '">').join("");
  const dt = get("meta","dating") || {}, h = home();
  const mon2 = mondayIso(), op = all("wins").filter(w => (w.key === "opener" || w.key === "date" || w.key === "event") && String(w.date) >= mon2);
  if ($("pe-dating")) $("pe-dating").innerHTML = '<div class="lab"><span>♥ Dating</span><span>' + esc(h.boss ? "Boss: " + h.boss.name : "") + '</span></div><div class="focus-s">' + esc(dt.title || "The life you're building room for.") + '</div>' +
    '<div class="dstats"><span><b>' + op.filter(w => w.key === "opener").length + '</b>openers this week</span><span><b>' + op.filter(w => w.key === "event").length + '</b>events</span><span><b>' + op.filter(w => w.key === "date").length + '</b>dates</span></div>' +
    '<div class="chips" style="margin:10px 0"><button class="chip sm" data-dw="opener">Talked to someone new <span>+20</span></button><button class="chip sm" data-dw="run">Run club <span>+10</span></button><button class="chip sm" data-dw="event">Event <span>+20</span></button><button class="chip sm" data-dw="date">Date <span>+100</span></button></div>' +
    ((dt.where || []).length ? '<div class="lab" style="margin:8px 0 4px">Where this week</div>' + dt.where.map(x => '<div class="row"><span class="t">' + esc(x.t) + '<span>' + esc(x.w || "") + '</span></span></div>').join("") : "") +
    ((dt.rules || []).length ? '<details style="margin-top:8px"><summary class="lab" style="margin:0"><span>Your rules</span><span>▾</span></summary>' + dt.rules.map(r => '<div class="small" style="padding:4px 0">· ' + esc(r) + '</div>').join("") + ((dt.why || []).length ? '<div class="lab" style="margin:10px 0 4px">Why</div>' + dt.why.map(r => '<div class="small" style="padding:4px 0">' + esc(r) + '</div>').join("") : "") + '</details>' : "");
  const ws = all("wish"), want = ws.filter(w => w.state === "want").length, bought = ws.filter(w => w.state === "bought").length;
  const pics = ws.filter(w => w.state === "want" && w.img && !w.saving).slice(0,4);
  $("pe-wish").innerHTML = '<div class="hd"><span>Wishlist</span><span>' + want + ' wanted ›</span></div><div class="wpics">' + pics.map(w => '<img src="' + esc(w.img) + '" alt="" loading="lazy">').join("") + '</div>';
  let last = -1;
  $("bday-list").innerHTML = ps.map(p => { const mo = p.next.getMonth(), head = mo !== last ? '<div class="mon">' + MONTHS[mo] + '</div>' : ""; last = mo;
    return head + '<div class="bday' + (p.days <= 14 && !p.gentle ? " soon" : "") + '"><span class="d">' + p.d + '</span><span>' + esc(p.name) + '</span><span class="in">' + esc(inText(p.days)) + '<button class="x" data-bdel="' + esc(p.name) + '" aria-label="Remove ' + esc(p.name) + '">×</button></span></div>'; }).join("");
}
$("bday-day").innerHTML = '<option value="">Day</option>' + [...Array(31)].map((_,i) => "<option>" + (i+1) + "</option>").join("");
$("bday-month").innerHTML = '<option value="">Month</option>' + MONTHS.map((m,i) => '<option value="' + (i+1) + '">' + m.slice(0,3) + "</option>").join("");
document.addEventListener("click", e => {
  const d = e.target.closest("[data-bdel]"); if (d){ const P = get("meta","people") || {}, hidden = (P.hidden || []).concat([d.dataset.bdel]); update("meta","people",{hidden}); const b = all("birthdays").find(x => x.name === d.dataset.bdel); toast($("bday-toast"), "Removed " + esc(d.dataset.bdel) + ".", () => update("meta","people",{hidden:hidden.filter(x => x !== d.dataset.bdel)})); return; }
  const dw = e.target.closest("[data-dw]"); if (dw){ logWin(({date:{key:"date", label:"Date", xp:100}, run:{key:"run", label:"Run club", xp:10}, event:{key:"event", label:"Event attended", xp:20}})[dw.dataset.dw] || {key:"opener", label:"Talked to someone new", xp:20}, $("pe-callToast"), dw); }
});
$("pe-called").addEventListener("click", () => logWin({key:"call", label:"Called someone I love", xp:10}, $("pe-callToast"), $("pe-called")));
$("pe-texted").addEventListener("click", () => logWin({key:"text", label:"Texted someone I love", xp:5}, $("pe-callToast"), $("pe-texted")));
$("gifts-form").addEventListener("submit", e => { e.preventDefault();
  const raw = $("gifts-idea").value.trim(), m = raw.match(/^(.+?)\s+for\s+([^,]+)$/i), t = m ? m[1].trim() : raw, who = m ? m[2].trim() : "";
  if (!t){ $("gifts-toast").textContent = "Type the idea, then 'for' and who."; return; }
  const id = add("giftIdeas", {who, t, at:nowIso(), given:false});
  $("gifts-idea").value = "";
  toast($("gifts-toast"), "Saved for " + esc(who) + ".", () => del("giftIdeas", id)); });
$("bday-form").addEventListener("submit", e => { e.preventDefault();
  const name = $("bday-name").value.trim(), d = Number($("bday-day").value), m = Number($("bday-month").value);
  if (!name || !d || !m){ $("bday-toast").textContent = "Add a name, a day and a month."; return; }
  if (new Date(2024, m-1, d).getMonth() !== m-1){ $("bday-toast").textContent = MONTHS[m-1] + " doesn't have a " + d + "."; return; }
  const id = add("birthdays", {name, m, d, note:"", at:nowIso(), synced:false});
  $("bday-name").value = ""; $("bday-day").value = ""; $("bday-month").value = "";
  toast($("bday-toast"), "Saved " + esc(name) + ", " + d + " " + MONTHS[m-1] + ".", () => del("birthdays", id)); });

/* ---------- Wishlist ---------- */
let wiCat = "Wanted";
function renderWish(){
  const ws = all("wish").filter(w => !w.saving).sort((a,b) => (a.order ?? 999) - (b.order ?? 999));
  const cats = ["Wanted","Drops"].concat([...new Set(ws.map(w => w.cat).filter(c => c && c !== "Drops"))]).concat(["Bought","Passed"]);
  $("wi-count").textContent = ws.filter(w => w.state === "bought").length + " bought";
  $("wi-cats").innerHTML = cats.map(c => '<button class="chip sm' + (c === wiCat ? " on" : "") + '" data-wcat="' + esc(c) + '">' + esc(c) + '</button>').join("");
  const pickList = wiCat === "Wanted" ? ws.filter(w => w.state === "want") : wiCat === "Bought" ? ws.filter(w => w.state === "bought") : wiCat === "Passed" ? ws.filter(w => w.state === "pass") : ws.filter(w => w.cat === wiCat && w.state !== "pass");
  if (wiCat === "Drops") pickList.sort((a,b) => String(b.at).localeCompare(String(a.at)));
  $("wi-list").innerHTML = pickList.length ? '<section class="panel">' + pickList.map(w => '<div class="goal wrow">' + (w.img ? '<a href="' + esc(w.url || "#") + '" target="_blank" rel="noopener"><img src="' + esc(w.img) + '" alt="" loading="lazy"></a>' : '<span class="gph"></span>') + '<span class="t"><b>' + esc(w.name) + '</b><span>' + esc([w.brand, w.pr || (w.price ? eur(w.price) : "")].filter(Boolean).join(" · ")) + '</span>' + (w.why ? '<span>' + esc(w.why) + '</span>' : "") + '<span class="chips" style="margin-top:6px">' + ["want","bought","pass"].map(st => '<button class="chip sm' + (w.state === st ? " on" : "") + '" data-ws="' + esc(w.id) + '" data-st="' + st + '">' + ({want:"Want",bought:"Bought",pass:"Pass"})[st] + '</button>').join("") + '</span></span>' + (w.cat === "Drops" ? '<button class="x" data-wdel="' + esc(w.id) + '" aria-label="Delete">×</button>' : '<span></span>') + '</div>').join("") + '</section>' : '<div class="empty" style="padding:0 6px">Nothing here yet.</div>';
  const m = get("meta","money") || {}, big = all("wish").filter(w => w.saving && w.state !== "bought").sort((a,b) => (b.price||0) - (a.price||0));
  $("wi-goals").hidden = !big.length;
  $("wi-goals").innerHTML = '<div class="lab"><span>Saving for</span><span>tap + as you put money aside</span></div>' + big.map(w => { const pot = (m.pots2 || {})[w.id] || 0, pr = w.price || num(w.pr);
    return '<div class="goal">' + (w.img ? '<img src="' + esc(w.img) + '" alt="">' : '<span class="gph"></span>') + '<span class="t"><b>' + esc(w.name) + '</b><span>' + esc(w.brand || w.cat) + (pr ? " · " + eur(pr) : "") + '</span><span class="meter sm"><i style="width:' + (pr ? Math.min(100, Math.round(pot/pr*100)) : 0) + '%"></i></span><span class="chips" style="margin-top:6px"><button class="chip sm" data-pot="' + esc(w.id) + '" data-amt="100">+€100</button><button class="chip sm" data-pot="' + esc(w.id) + '" data-amt="500">+€500</button>' + (pot ? '<button class="chip sm" data-pot="' + esc(w.id) + '" data-amt="-100">−€100</button>' : "") + '</span></span><span class="small">' + (pot ? eur(pot) + (pr ? "<br>" + Math.round(pot/pr*100) + "%" : "") : "start") + '</span></div>'; }).join("");
  $("wi-goals").hidden = !big.length;
}
document.addEventListener("click", e => {
  const c = e.target.closest("[data-wcat]"); if (c){ wiCat = c.dataset.wcat; render(); return; }
  const s = e.target.closest("[data-ws]"); if (s){ const w = get("wish", s.dataset.ws); if (!w) return; const st = w.state === s.dataset.st ? "" : s.dataset.st; update("wish", s.dataset.ws, {state:st, at:nowIso()}); return; }
  const d = e.target.closest("[data-wdel]"); if (d){ const id = d.dataset.wdel, keep = get("wish", id); del("wish", id); toast($("wi-toast"), "Deleted.", () => set("wish", id, keep)); }
});
$("wi-form").addEventListener("submit", e => { e.preventDefault(); const t = $("wi-text").value.trim(); if (!t) return;
  const isUrl = /^https?:\/\//i.test(t); let name = t; if (isUrl){ try{ name = new URL(t).hostname.replace(/^www\./,""); }catch(err){} }
  const id = add("wish", {cat:"Drops", brand:"", name, url:isUrl ? t : "", why:"", pr:"", img:"", state:"want", at:nowIso(), order:-1});
  $("wi-text").value = ""; wiCat = "Drops"; toast($("wi-toast"), "Added to Drops.", () => del("wish", id)); });

/* ---------- Admin ---------- */
const shopHas = t => all("shop").some(x => !x.done && x.t.toLowerCase() === t.toLowerCase());
function renderShop(){
  // Shopping list (27 Nov 2026, lives at the top of Admin). Easy above all: tap a row to tick it, ticked ones
  // clear themselves after 6 hours, and anything bought before comes back as a one-tap chip.
  const now = Date.now(), stale = all("shop").filter(x => x.done && x.doneAt && now - new Date(x.doneAt).getTime() > 6*3600000);
  if (stale.length){ stale.forEach(x => del("shop", x.id)); return; }
  const shop = all("shop").sort((a,b) => (a.done - b.done) || String(a.at).localeCompare(String(b.at))), left = shop.filter(x => !x.done).length;
  const onList = new Set(shop.filter(x => !x.done).map(x => x.t.toLowerCase())), usual = ((get("meta","shopUsual") || {}).items || []).filter(t => !onList.has(t.toLowerCase())).slice(0,12);
  $("shop-lab").textContent = "Shopping list" + (left ? " · " + left + " to get" : "");
  $("shop-list").innerHTML = shop.map(x => '<div class="shoprow' + (x.done ? " done" : "") + '"><button class="shopt" data-shop="' + esc(x.id) + '" aria-pressed="' + !!x.done + '"><span class="sc">' + (x.done ? "✓" : "") + '</span><span>' + esc(x.t) + fileHtml(x) + '</span></button><button class="x" data-shopdel="' + esc(x.id) + '" aria-label="Remove ' + esc(x.t) + '">×</button></div>').join("");
  $("shop-usual").innerHTML = usual.length ? '<div class="small" style="margin:10px 0 6px">Again?</div><div class="chips">' + usual.map(t => '<button class="chip sm" data-shopadd="' + esc(t) + '">+ ' + esc(t) + '</button>').join("") + '</div>' : "";
}
// Admin, grouped (27 Nov 2026, his ask: "group it by stuff and a list I can toggle", urgent = due in under 7 days)
const AGROUPS = ["Chores","Money","Tax and paperwork","Security","Trips","Phone","Other"];
const MON3 = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
function adminDue(s){
  if (s.due) return s.due;
  const m = String(s.date || "").toLowerCase().match(/(\d{1,2})\s+([a-z]{3})[a-z]*\s*(\d{4})?/); if (!m) return "";
  const mi = MON3.indexOf(m[2]); if (mi < 0) return "";
  const t = new Date(todayIso() + "T12:00:00"); let y = m[3] ? Number(m[3]) : t.getFullYear();
  let d = new Date(y, mi, Number(m[1]), 12); if (!m[3] && d - t > 200*86400000) d = new Date(y-1, mi, Number(m[1]), 12); else if (!m[3] && t - d > 160*86400000) d = new Date(y+1, mi, Number(m[1]), 12);
  return localIso(d);
}
const everyTxt = n => n == 7 ? "every week" : n == 14 ? "every 2 weeks" : n == 28 ? "every 4 weeks" : n == 30 ? "every month" : "every " + n + " days";
const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + Number(n)); return localIso(d); };
const daysTo = iso => Math.round((new Date(iso + "T12:00:00") - new Date(todayIso() + "T12:00:00"))/86400000);
const aOpen = () => ls("lifeos-adminOpen") || {};
function renderAdmin(){
  renderShop();
  const steps = all("admin").sort((a,b) => (a.order||0) - (b.order||0)), done = steps.filter(s => s.state === "done").sort((a,b) => String(b.doneAt||"").localeCompare(String(a.doneAt||"")));
  const mstart = todayIso().slice(0,8) + "01", won = done.filter(s => String(s.doneAt||"") >= mstart).length;
  $("admin-count").textContent = won ? won + " won this month" : (steps.length ? done.length + " of " + steps.length + " done" : "");
  $("admin-bar").style.width = steps.length ? Math.round(done.length/steps.length*100) + "%" : "0%";
  const live = steps.filter(s => s.state !== "done"), rank = {you:0, due:0, wait:1, park:2};
  const when = s => { const d = adminDue(s); if (!d) return s.date || ""; const n = daysTo(d); return n < 0 ? (-n === 1 ? "1 day late" : -n + " days late") : n === 0 ? "today" : n === 1 ? "tomorrow" : "in " + n + " days"; };
  const row = s => { const d = adminDue(s), late = d && daysTo(d) < 0;
    return '<div class="step' + (s.state === "done" ? " done" : "") + (s.state === "park" ? " parked" : "") + '"><button class="tick' + (s.state === "done" ? " on" : "") + '" data-tick="' + esc(s.id) + '" aria-label="' + (s.state === "done" ? "Mark not done: " : "Mark done: ") + esc(s.t) + '">' + (s.state === "done" ? "✓" : "") + '</button><span class="t"><b style="font-weight:500" data-aedit="' + esc(s.id) + '">' + linkT(s.t) + '</b>' + fileHtml(s) + '<span>' + (s.state === "done" ? esc(s.date || "") : '<em class="' + (late ? "late" : "") + '">' + esc(when(s)) + '</em>' + (s.every ? " · " + everyTxt(s.every) : "") + (s.state === "wait" ? " · waiting" : s.state === "park" ? " · parked" : "")) + '</span></span><button class="x" data-adel="' + esc(s.id) + '" aria-label="Delete ' + esc(s.t) + '">×</button></div>'; };
  // Urgent: on you or waiting, due in under 7 days or late
  const urgent = live.filter(s => s.state !== "park" && adminDue(s) && daysTo(adminDue(s)) < 7).sort((a,b) => adminDue(a).localeCompare(adminDue(b)));
  const uIds = new Set(urgent.map(s => s.id));
  $("admin-next").innerHTML = urgent.length ? '<div class="lab"><span>This week</span><span>' + urgent.length + '</span></div>' + urgent.map(row).join("") : '<div class="empty">Nothing due this week.</div>';
  // Groups, folded, open state remembered on this phone
  const open = aOpen(), grp = s => AGROUPS.includes(s.g) ? s.g : (/^cut-/.test(s.id) ? "Money" : "Other");
  $("admin-road").innerHTML = AGROUPS.map(g => { const items = live.filter(s => grp(s) === g && !uIds.has(s.id)).sort((a,b) => (rank[a.state]||0) - (rank[b.state]||0) || String(adminDue(a)||"9").localeCompare(String(adminDue(b)||"9")));
      if (!items.length) return ""; const mine = items.filter(s => s.state === "you" || s.state === "due").length;
      return '<details class="agroup" data-ag="' + esc(g) + '"' + (open[g] ? " open" : "") + '><summary><span>' + esc(g) + '</span><span class="small">' + items.length + ' ▾</span></summary>' + items.map(row).join("") + '</details>'; }).join("") || '<div class="empty">All clear.</div>';
  $("admin-done").innerHTML = done.map(row).join("");
  $("admin-g").innerHTML = AGROUPS.map(g => '<option' + (g === "Other" ? " selected" : "") + '>' + g + '</option>').join("");
}
document.addEventListener("toggle", e => { const g = e.target.dataset && e.target.dataset.ag; if (!g) return; const o = aOpen(); o[g] = e.target.open; ls("lifeos-adminOpen", o); }, true);
document.addEventListener("click", e => {
  const x = e.target.closest("[data-adel]"); if (x){ const id = x.dataset.adel, keep = get("admin", id); del("admin", id); toast($("admin-toast"), "Deleted: " + esc(keep ? keep.t : ""), () => set("admin", id, keep)); return; }
  const t = e.target.closest("[data-tick]"); if (!t) return; const s = get("admin", t.dataset.tick); if (!s) return;
  if (s.every && s.state !== "done"){ const d = todayIso(), nd = addDays(d, s.every); set("wins", "admin-" + t.dataset.tick + "-" + d, {key:"admin", label:"Chore · " + s.t, xp:10, date:d, at:nowIso(), synced:false}); update("admin", t.dataset.tick, {due:nd, date:fmt(nd), lastDone:d}); pop(10, t); return; }
  const wid = "admin-" + t.dataset.tick;
  if (s.state === "done"){ update("admin", t.dataset.tick, {state:s.prev || "you", tickedByYou:false}); if (get("wins", wid)) del("wins", wid); }
  else { update("admin", t.dataset.tick, {prev:s.state, state:"done", tickedByYou:true, doneAt:todayIso()}); set("wins", wid, {key:"admin", label:"Admin · " + s.t, xp:10, date:todayIso(), at:nowIso(), synced:false}); pop(10, t); } });
document.addEventListener("click", e => { const a = e.target.closest("[data-aedit]"); if (!a || a.querySelector("input") || e.target.closest("a")) return; const id = a.dataset.aedit, s = get("admin", id); if (!s) return;
  a.innerHTML = '<input class="field" value="' + esc(s.t) + '" style="padding:6px 10px">'; const i = a.querySelector("input"); i.focus(); i.select();
  const done = () => { const v = i.value.trim(); if (v && v !== s.t) update("admin", id, {t:v}); else render(); };
  i.addEventListener("blur", done); i.addEventListener("keydown", ev => { if (ev.key === "Enter") i.blur(); if (ev.key === "Escape"){ i.value = s.t; i.blur(); } }); });
$("admin-form").addEventListener("submit", e => { e.preventDefault(); const t = $("admin-text").value.trim(); if (!t) return;
  const due = $("admin-due").value, g = $("admin-g").value || "Other", every = Number($("admin-every").value) || 0;
  const id = add("admin", {t, w:"Added in the app", state:"you", order:-Date.now()/1e9, date:due ? fmt(due) : "", due: due || (every ? todayIso() : ""), g, src:"app", ...(every ? {every} : {})}); $("admin-text").value = ""; $("admin-due").value = ""; $("admin-every").value = "";
  toast($("admin-toast"), "Added.", () => del("admin", id)); });

/* ---------- Render ---------- */
/* ---------- Offline time (25 Dec 2026, his ask: hours offline on Home, with a weekly goal) ----------
   offtime/<id>: one doc per stretch {min, date, at, wid}. meta/offtime: {goalH, start} (start = the running stretch). */
const otCfg = () => get("meta","offtime") || {}, otGoal = () => Number(otCfg().goalH) || 5;
const otTxt = m => { m = Math.round(m); const h = Math.floor(m/60), r = m % 60; return h ? h + "h" + (r ? pad(r) : "") : r + " min"; };
const otWeek = () => { const mon = mondayIso(); return all("offtime").filter(x => String(x.date) >= mon); };
const otSum = () => otWeek().reduce((a,x) => a + (Number(x.min)||0), 0);
function otSync(el){ xpTick("offgoal-" + mondayIso(), otSum() >= otGoal()*60, {key:"offgoal", label:"Offline goal hit · " + otGoal() + "h", xp:20}, el); }
function otLog(min, date, el){ min = Math.round(min); const xp = Math.max(1, Math.round(min/6));
  const wid = add("wins", {key:"offtime", label:"Offline · " + otTxt(min), xp, date, at:nowIso(), synced:false}); pop(xp, el);
  const id = add("offtime", {min, date, at:nowIso(), wid}); otSync(null);
  toast($("home-otToast"), otTxt(min) + " offline logged. +" + xp + ".", () => { del("offtime", id); const w = get("wins", wid); if (w && !w.synced) del("wins", wid); otSync(null); }); }
function renderOfftime(){
  const sum = otSum(), goal = otGoal(), pct = Math.min(100, Math.round(sum/(goal*60)*100)), st = otCfg().start, left = goal*60 - sum;
  const days = weekDays().map(localIso), by = days.map(d => otWeek().filter(x => x.date === d).reduce((a,x) => a + (Number(x.min)||0), 0));
  $("home-offtime").innerHTML = '<div class="lab"><span>📵 Offline this week</span><button class="link" id="ot-goal">Goal ' + goal + 'h</button></div>' +
    '<div class="othead"><b class="otn">' + (sum ? otTxt(sum) : "0h") + '</b><span class="small">' + (left > 0 ? otTxt(left) + " to go" : "Goal hit ✓") + '</span></div>' +
    '<div class="bar otbar"><i style="width:' + pct + '%"></i></div>' +
    '<div class="otdays">' + days.map((d,i) => '<span class="' + (by[i] ? "on" : "") + (d === todayIso() ? " today" : "") + '">' + "MTWTFSS"[i] + '<small>' + (by[i] ? otTxt(by[i]) : "·") + '</small></span>').join("") + '</div>' +
    (st ? '<button class="btn solid otgo" id="ot-stop">I\'m back · offline since ' + new Date(st).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"}) + '</button><button class="link otcancel" id="ot-cancel">Cancel this one</button>'
        : '<button class="btn solid otgo" id="ot-start">Go offline now</button><div class="chips otadd"><button class="chip" data-ot="30">+30 min</button><button class="chip" data-ot="60">+1h</button><button class="chip" data-ot="120">+2h</button></div>');
}
document.addEventListener("click", e => {
  const c = e.target.closest("[data-ot]"); if (c){ otLog(Number(c.dataset.ot), todayIso(), c); return; }
  if (e.target.closest("#ot-start")){ update("meta","offtime",{start:nowIso()}); $("home-otToast").textContent = "Started. Put the phone away, tap when you're back."; return; }
  if (e.target.closest("#ot-cancel")){ update("meta","offtime",{start:""}); $("home-otToast").textContent = "Cancelled, nothing logged."; return; }
  const b = e.target.closest("#ot-stop"); if (b){ const st = otCfg().start; if (!st) return; let min = (Date.now() - new Date(st))/60000;
    // Forgot to stop it: past 12 hours, ask instead of guessing.
    if (min > 720){ const v = prompt("That ran for " + otTxt(min) + ". How many hours were you really offline?", ""); if (v === null) return; const h = Number(String(v).replace(",", ".")); if (!(h > 0) || h*60 > min){ $("home-otToast").textContent = "Type the hours as a number, like 3 or 2.5."; return; } min = h*60; }
    const day = localIso(new Date(new Date(st).getTime() - DAY_START_H*3600000)); update("meta","offtime",{start:""});
    if (min < 1){ $("home-otToast").textContent = "Under a minute, not logged."; return; } otLog(min, day, b); return; }
  if (e.target.closest("#ot-goal")){ const v = prompt("Hours offline a week", otGoal()); if (v === null) return; const h = Number(String(v).replace(",", ".")); if (h > 0 && h <= 100){ update("meta","offtime",{goalH:h}); otSync(null); } }
});

/* ---------- Front of Home (27 Dec 2026, his ask: "crazy easy to go in and use every day") ----------
   One short screen: his own line, A B Z, one box for anything, today, four tiles. All the rest sits in one fold.
   meta/abz {z,a,b,done}. Photos and voice notes go to the private `drops` bucket; docs hold {file, ft}. */
const linkT = t => esc(t).replace(/https?:\/\/[^\s<]+/g, u => { let n = u; try{ n = new URL(u.replace(/&amp;/g,"&")).hostname.replace(/^www\./,""); }catch(e){} return '<a href="' + u + '" target="_blank" rel="noopener" class="dlink">' + esc(n) + ' ↗</a>'; });
const fileHtml = d => !d.file ? "" : d.ft === "aud" ? '<audio controls preload="none" class="daud" data-file="' + esc(d.file) + '"></audio>' : '<img class="dimg" alt="" data-file="' + esc(d.file) + '">';
const signed = {};
function hydrateFiles(){ document.querySelectorAll("[data-file]").forEach(async el => { const p = el.dataset.file; if (el.src || !p) return;
  if (p.startsWith("data:")){ el.src = p; return; } if (!sb) return;
  const c = signed[p]; if (c && c.until > Date.now()){ el.src = c.u; return; }
  try{ const r = await sb.storage.from("drops").createSignedUrl(p, 3600); if (r.data){ signed[p] = {u:r.data.signedUrl, until:Date.now() + 3000000}; el.src = r.data.signedUrl; } }catch(e){} }); }
const DK = [["todo","To do"],["note","Note"],["win","Win"],["buy","Buy"]];
let dropKind = "todo", dropBlob = null, dropFt = "", dropUrl = "", rec = null, lineI = Math.floor(Math.random()*997), dropBusy = false;
const abz = () => get("meta","abz") || {};
function renderFront(){
  $("drop-kinds").innerHTML = DK.map(([k,n]) => '<button type="button" class="dk' + (k === dropKind ? " on" : "") + '" data-dk="' + k + '" aria-pressed="' + (k === dropKind) + '">' + n + '</button>').join("");
  // His own "who I want to be" lines from Tonight, a different one each time he opens the app.
  const seen = new Set(), lines = all("tonight").flatMap(t => (t.be || []).filter(x => x && x.trim().length > 7).map(x => ({x:x.trim(), d:t.id}))).filter(o => { const k = o.x.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  const ln = lines.length ? lines[lineI % lines.length] : null; $("home-line").hidden = !ln; if (ln) $("home-line").innerHTML = esc(ln.x) + '<span class="small">You wrote this on ' + esc(fmt(ln.d)) + '</span>';
  const z = abz(), did = z.done === todayIso();
  $("home-abz").innerHTML = z.b || z.z ? '<span class="abzz"><i>Z</i><span>' + esc(z.z || "Set where you're going") + '</span></span><span class="abzb' + (did ? " done" : "") + '"><span><small>B · the only thing to do next</small>' + esc(z.b || "Set the next step") + '</span><span class="c" data-bdone="1" role="checkbox" aria-checked="' + did + '" aria-label="Step done">' + (did ? "✓" : "") + '</span></span>' : '<span class="abzz"><i>Z</i><span>Tap to set A, B, Z</span></span>';
  // Today: late first, three at most
  const live = all("admin").filter(s => s.state !== "done" && s.state !== "park" && s.state !== "wait"), dated = live.filter(s => adminDue(s) && daysTo(adminDue(s)) < 7).sort((a,b) => Math.abs(daysTo(adminDue(a))) - Math.abs(daysTo(adminDue(b))));  // closest to today first, old late ones wait in To do
  const fresh = live.filter(s => !adminDue(s) && s.src === "drop").sort((a,b) => String(b.at||"").localeCompare(String(a.at||""))), L = fresh.concat(dated).slice(0,3), n = live.length;
  $("home-today").innerHTML = '<div class="lab"><span>To do</span><a href="#admin">' + (n > L.length ? "All " + n + " ›" : "Open ›") + '</a></div>' + (L.length ? L.map(s => { const d = adminDue(s), k = d ? daysTo(d) : null; return '<div class="step"><button class="tick" data-tick="' + esc(s.id) + '" aria-label="Mark done: ' + esc(s.t) + '"></button><span class="t"><b style="font-weight:500">' + linkT(s.t) + '</b>' + fileHtml(s) + (k == null ? "" : '<span>' + (k < 0 ? '<em class="late">' + (-k) + (k === -1 ? " day late" : " days late") + '</em>' : k === 0 ? "today" : k === 1 ? "tomorrow" : "in " + k + " days") + '</span>') + '</span></div>'; }).join("") : '<div class="small">Nothing due this week.</div>');
  // Four tiles
  const td = tonightDoc(), br = ((get("daily", todayIso()) || {}).breath || 0) >= 1, sc = scraps(), pie = pies(), lp = pie[0], low = lp ? pieLow(lp) : null, off = otSum(), run = otCfg().start;
  const four = [
    '<button class="tile3' + (br ? " ok" : "") + '" id="home-breathe2"><div class="hd"><span>Morning</span><span>' + (br ? "✓" : "›") + '</span></div><div><div class="n">Breathe</div><div class="small">' + (br ? "done today" : mmss(brWeek().target) + ", then one line") + '</div></div></button>',
    '<a class="tile3 eve' + (td.done ? " ok" : "") + '" href="#tonight"><div class="hd"><span>Evening</span><span>' + (td.done ? "✓" : "›") + '</span></div><div><div class="n">Tonight</div><div class="small">' + (td.done ? "saved" : "wins, thanks, who I'll be") + '</div></div></a>',
    '<a class="tile3" href="#wins"><div class="hd"><span>Wins</span><span>›</span></div><div><div class="n">' + sc.length + '</div><div class="small clip">' + esc(sc[0] ? sc[0].t : "your scrapbook") + '</div></div></a>',
    '<a class="tile3" href="#pie"><div class="hd"><span>Pie of life</span><span>›</span></div><div><div class="n">' + (lp ? pieAvg(lp) : "Score it") + '</div><div class="small">' + (low ? "thinnest: " + esc(low[1].toLowerCase()) : "one minute") + '</div></div></a>'];
  if (new Date().getHours() >= 18 || new Date().getHours() < DAY_START_H) four.unshift(four.splice(1,1)[0]);  // evening: Tonight first
  $("home-day").innerHTML = four.slice(0,2).join(""); $("home-four").innerHTML = four.slice(2).join("") + '<button class="offrow" id="home-offgo"><span>📵 Offline this week</span><b>' + (run ? "running now" : (off ? otTxt(off) : "0h") + " of " + otGoal() + "h") + ' ›</b></button>';
}
document.addEventListener("click", e => {
  const k = e.target.closest("[data-dk]"); if (k){ dropKind = k.dataset.dk; renderFront(); $("drop-t").placeholder = {todo:"Drop anything", note:"What's on your mind?", win:"What went well?", buy:"What to buy, commas for several"}[dropKind]; $("drop-t").focus(); return; }
  if (e.target.closest("[data-bdone]")){ const on = abz().done !== todayIso(); update("meta","abz",{done:on ? todayIso() : ""}); xpTick("abz-" + todayIso(), on, {key:"abz", label:"B done · " + String(abz().b || "").slice(0,40), xp:10}, e.target); return; }
  if (e.target.closest("#home-abz")){ const z = abz(); ["z","a","b"].forEach(x => { $("z-" + x).value = z[x] || ""; }); $("zsheet").hidden = false; return; }
  if (e.target.closest("#home-breathe2")){ brOpen(); return; }
  if (e.target.closest("#home-offgo")){ $("home-moreWrap").open = true; setTimeout(() => $("home-offtime").scrollIntoView({behavior:"smooth", block:"center"}), 60); return; }
  if (e.target.closest("#drop-x")){ dropClear(); return; }
});
$("zsheet-close").addEventListener("click", () => { $("zsheet").hidden = true; });
$("zsheet").addEventListener("click", e => { if (e.target.id === "zsheet") $("zsheet").hidden = true; });
$("zsheet-save").addEventListener("click", () => { const old = abz(), b = $("z-b").value.trim(); update("meta","abz",{z:$("z-z").value.trim(), a:$("z-a").value.trim(), b, done:b === old.b ? (old.done || "") : "", at:nowIso(), past:b !== old.b && old.b ? [{b:old.b, at:old.at || ""}].concat(old.past || []).slice(0,60) : (old.past || [])}); $("zsheet").hidden = true; });
function dropClear(){ if (dropUrl) URL.revokeObjectURL(dropUrl); dropBlob = null; dropFt = ""; dropUrl = ""; $("drop-img").value = ""; $("drop-prev").hidden = true; $("drop-prev").innerHTML = ""; }
function dropShow(){ dropUrl = URL.createObjectURL(dropBlob); $("drop-prev").hidden = false; $("drop-prev").innerHTML = (dropFt === "aud" ? '<audio controls src="' + dropUrl + '"></audio>' : '<img alt="" src="' + dropUrl + '">') + '<button type="button" class="x" id="drop-x" aria-label="Remove">×</button>'; }
async function shrink(f){ const url = URL.createObjectURL(f); try{ const im = await new Promise((ok,no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; }); const s = Math.min(1, 1280/Math.max(im.width, im.height)), cv = document.createElement("canvas"); cv.width = Math.round(im.width*s); cv.height = Math.round(im.height*s); cv.getContext("2d").drawImage(im,0,0,cv.width,cv.height); return await new Promise((ok,no) => cv.toBlob(b => b ? ok(b) : no(new Error("photo")), "image/jpeg", .8)); } finally { URL.revokeObjectURL(url); } }
$("drop-img").addEventListener("change", async e => { const f = e.target.files[0]; if (!f) return; try{ const b = await shrink(f); dropClear(); dropBlob = b; dropFt = "img"; dropShow(); }catch(err){ $("drop-toast").textContent = "Couldn't read that photo."; } });
$("drop-mic").addEventListener("click", async () => { if (rec){ rec.stop(); return; }
  try{ const st = await navigator.mediaDevices.getUserMedia({audio:true}), parts = []; rec = new MediaRecorder(st); rec.ondataavailable = ev => parts.push(ev.data);
    rec.onstop = () => { st.getTracks().forEach(t => t.stop()); const type = rec.mimeType || "audio/mp4"; rec = null; $("drop-mic").classList.remove("live"); $("drop-toast").textContent = ""; dropClear(); dropBlob = new Blob(parts, {type}); dropFt = "aud"; dropShow(); };
    rec.start(); $("drop-mic").classList.add("live"); $("drop-toast").textContent = "Recording. Tap the mic to stop.";
  }catch(err){ rec = null; $("drop-toast").textContent = "The mic is off for this app. The keyboard mic works too."; } });
async function dropUpload(){ if (!dropBlob) return ""; if (!sb) return await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(dropBlob); });
  const ext = dropFt === "img" ? "jpg" : /webm/.test(dropBlob.type) ? "webm" : "m4a", p = todayIso() + "/" + rid() + "." + ext, r = await sb.storage.from("drops").upload(p, dropBlob, {contentType:dropBlob.type || "application/octet-stream"}); if (r.error) throw r.error; return p; }
$("drop-form").addEventListener("submit", async e => { e.preventDefault(); if (dropBusy) return; if (rec){ rec.stop(); return; } let t = $("drop-t").value.trim(); if (!t && !dropBlob) return;
  const kind = dropKind, ft = dropFt, T = $("drop-toast"); let file = ""; dropBusy = true;
  try{ if (dropBlob){ T.textContent = "Saving…"; file = await dropUpload(); } }catch(err){ dropBusy = false; T.textContent = "No signal for the file. It's still here, tap send again."; return; }
  dropBusy = false; const x = file ? {file, ft} : {}, name = t || (ft === "aud" ? "Voice note" : "Photo"); $("drop-t").value = ""; dropClear();
  if (kind === "todo"){ const id = add("admin", Object.assign({t:name, w:"Dropped on Home", state:"you", order:-Date.now()/1e9, date:"", due:"", g:"Other", src:"drop", at:nowIso()}, x)); toast(T, "On your list.", () => del("admin", id)); }
  else if (kind === "note"){ const id = add("thoughts", Object.assign({t:name, at:nowIso(), date:todayIso(), thread:"", src:"app"}, x)); toast(T, "Kept in Think.", () => del("thoughts", id)); }
  else if (kind === "win"){ const id = add("scraps", Object.assign({t:name, date:todayIso(), at:nowIso()}, x)); xpTick("scrap-" + id, true, {key:"scrap", label:"Win · " + name.slice(0,40), xp:5}, $("drop-form")); toast(T, "In your scrapbook. +5", () => { del("scraps", id); xpTick("scrap-" + id, false, {}, null); }); }
  else { const ids = (file ? [name] : name.split(",").map(s => s.trim()).filter(Boolean)).filter(s => !shopHas(s)).map(s => add("shop", Object.assign({t:s, done:false, at:nowIso()}, x))); toast(T, "On the shopping list.", () => ids.forEach(i => del("shop", i))); } });

/* ---------- Wins scrapbook ---------- */
// Cookie jar entries carry loose dates ("29 Nov", "Oct", "since Oct"); all of them are from the 2026 season or later.
function cookieIso(x){ if (x.at) return localIso(new Date(x.at)); const m = String(x.d || "").toLowerCase().match(/(\d{1,2})?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/); return m ? "2026-" + pad(MON3.indexOf(m[2]) + 1) + "-" + pad(Number(m[1]) || 1) : "2026-10-01"; }
function scraps(){ return all("scraps").map(x => Object.assign({own:true}, x)).concat(cjList().map(x => ({t:x.t, n:x.n, date:cookieIso(x), dl:x.d, a:x.a}))).sort((a,b) => String(b.date).localeCompare(String(a.date)) || String(b.at||"").localeCompare(String(a.at||""))); }
let scMonth = "";
function renderWins(){ const S = scraps(), ms = [...new Set(S.map(x => x.date.slice(0,7)))]; if (!ms.includes(scMonth)) scMonth = ms[0] || ""; const L = S.filter(x => x.date.slice(0,7) === scMonth);
  $("sc-count").textContent = S.length + " kept"; const mn = m => MONTHS[Number(m.slice(5)) - 1];
  $("sc-months").innerHTML = ms.map(m => '<button class="chip' + (m === scMonth ? " on" : "") + '" data-scm="' + m + '">' + mn(m) + '<span>' + S.filter(x => x.date.slice(0,7) === m).length + '</span></button>').join("");
  $("sc-page").innerHTML = L.length ? '<section class="scpage"><h2>' + mn(scMonth) + '</h2><div class="scgrid">' + L.map((x,i) => '<article class="scrap s' + (i % 5) + (x.file ? " pic" : "") + '"><i class="tape"></i>' + fileHtml(x) + '<b>' + esc(x.t) + '</b>' + (x.n ? '<p>' + esc(x.n) + '</p>' : "") + '<small>' + esc(x.dl || fmt(x.date)) + (x.own ? '<button class="x" data-scx="' + esc(x.id) + '" aria-label="Remove ' + esc(x.t) + '">×</button>' : "") + '</small></article>').join("") + '</div></section><div class="toast" id="sc-toast" aria-live="polite"></div>' : '<div class="empty">Your first win goes here.</div>'; }
document.addEventListener("click", e => { const m = e.target.closest("[data-scm]"); if (m){ scMonth = m.dataset.scm; renderWins(); hydrateFiles(); return; }
  const x = e.target.closest("[data-scx]"); if (x){ const id = x.dataset.scx, keep = get("scraps", id); del("scraps", id); setTimeout(() => { const T = $("sc-toast"); if (T) toast(T, "Removed.", () => set("scraps", id, keep)); }, 80); } });

/* ---------- Pie of life ---------- */
const PIE = [["family","Family"],["love","Love"],["friends","Friends"],["body","Body"],["mind","Mind"],["work","Work"],["money","Money"],["fun","Fun"]], PIEC = ["#ff9f7a","#ff7d9c","#ffc76b","#6dffb0","#8fb8ff","#c7a4ff","#7fe3e0","#f3ef8b"];
const pies = () => all("pie").sort((a,b) => b.id.localeCompare(a.id));
const pieAvg = p => (PIE.reduce((a,[k]) => a + (Number(p.s[k])||0), 0)/PIE.length).toFixed(1), pieLow = p => PIE.slice().sort((a,b) => (p.s[a[0]]||0) - (p.s[b[0]]||0))[0];
let pieD = null;
function pieSvg(s, prev){ const R = 118, n = PIE.length, arc = (i,r) => { const a0 = -Math.PI/2 + i*2*Math.PI/n, a1 = a0 + 2*Math.PI/n; return "M0 0L" + (r*Math.cos(a0)).toFixed(1) + " " + (r*Math.sin(a0)).toFixed(1) + "A" + r + " " + r + " 0 0 1 " + (r*Math.cos(a1)).toFixed(1) + " " + (r*Math.sin(a1)).toFixed(1) + "Z"; };
  return '<svg viewBox="-165 -148 330 296" width="100%" role="img" aria-label="' + PIE.map(([k,t]) => t + " " + (s[k]||0)).join(", ") + '">' + PIE.map(([k,t],i) => { const am = -Math.PI/2 + (i+.5)*2*Math.PI/n, lx = 126*Math.cos(am), ly = 134*Math.sin(am) + 4; return '<path d="' + arc(i,R) + '" fill="rgba(225,255,240,.05)" stroke="rgba(225,255,240,.14)"/><path d="' + arc(i, Math.max(6, R*(s[k]||0)/10)) + '" fill="' + PIEC[i] + '" fill-opacity=".85" stroke="#04130f" stroke-width="1.5"/>' + (prev ? '<path d="' + arc(i, R*(prev[k]||0)/10) + '" fill="none" stroke="#fff" stroke-dasharray="3 4" stroke-opacity=".7"/>' : "") + '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" text-anchor="' + (Math.cos(am) > .5 ? "start" : Math.cos(am) < -.5 ? "end" : "middle") + '" fill="currentColor" font-size="12.5">' + t + '</text>'; }).join("") + '</svg>'; }
function pieDraw(){ const P = pies(), prev = P.find(p => p.id !== todayIso()), low = pieLow({s:pieD}), touched = pieD._t || P.length; const s = Object.assign({}, pieD); delete s._t; $("pie-svg").innerHTML = pieSvg(s, prev && prev.s); $("pie-read").textContent = touched ? "Thinnest slice: " + low[1] + ". Pick one small thing for it this week." + (prev ? " Dotted line: " + fmt(prev.id) + "." : "") : "Move each slider. First number that comes is the right one."; }
function renderPie(){ const P = pies(), last = P[0]; if (!pieD) pieD = Object.assign({}, last ? last.s : Object.fromEntries(PIE.map(([k]) => [k,5])));
  $("pie-when").textContent = last ? "last: " + fmt(last.id) : "first time"; if (!(document.activeElement && document.activeElement.dataset && document.activeElement.dataset.pk)) $("pie-rows").innerHTML = PIE.map(([k,t],i) => '<label class="pierow"><span><i style="background:' + PIEC[i] + '"></i>' + t + '</span><input type="range" min="1" max="10" step="1" value="' + pieD[k] + '" data-pk="' + k + '" aria-label="' + t + '" style="accent-color:' + PIEC[i] + '"><b>' + pieD[k] + '</b></label>').join(""); pieDraw(); }
document.addEventListener("input", e => { const k = e.target.dataset && e.target.dataset.pk; if (!k) return; pieD[k] = Number(e.target.value); pieD._t = 1; e.target.nextElementSibling.textContent = e.target.value; pieDraw(); });
$("pie-save").addEventListener("click", () => { const s = Object.assign({}, pieD); delete s._t; set("pie", todayIso(), {date:todayIso(), s, at:nowIso()}); xpTick("pie-" + todayIso(), true, {key:"pie", label:"Scored the pie of life", xp:10}, $("pie-save")); $("pie-toast").textContent = "Saved. Next time you'll see what moved."; });

let raf = 0;
const R = {home:renderHome, gravity:renderGravity, tonight:renderTonight, body:renderBody, money:renderMoney, think:renderThink, people:renderPeople, wish:renderWish, admin:renderAdmin, wins:renderWins, pie:renderPie};
/* Every fold says what it does (30 Nov 2026, his note: "easier to toggle and KNOW what im toggling, the text on those are always small"). Strips the old ▾ and adds a Show/Hide pill via CSS. */
function tidyToggles(){ document.querySelectorAll("details > summary:not(.tg)").forEach(sm => { sm.classList.add("tg"); sm.querySelectorAll("span").forEach(sp => { if (/^\s*[▾▴]\s*$/.test(sp.textContent)) sp.remove(); }); sm.childNodes.forEach(n => { if (n.nodeType === 3) n.textContent = n.textContent.replace(/\s*[▾▴]\s*$/, ""); }); }); }
function render(){ cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { (R[route] || renderHome)(); tidyToggles(); hydrateFiles(); }); }

/* ---------- Boot ---------- */
let session = null, offlineOk = false;
// Offline (a flight): if you've signed in on this phone before and the data is cached, open the app anyway.
// Taps queue up and sync once you're back online and the session refreshes.
const timeout = (pr, ms) => Promise.race([pr, new Promise(ok => setTimeout(() => ok({data:{session:null}, error:"timeout"}), ms))]);
async function reconnect(){
  if (!sb) return;
  if (session){ flush(); return; }
  const r = await timeout(sb.auth.getSession(), 5000); if (r.data && r.data.session){ session = r.data.session; offlineOk = false; ls("lifeos-authed", true); show(); pull(); live(); flush(); }
}
async function boot(){
  if (window.supabase && CFG.url && CFG.anonKey){
    sb = window.supabase.createClient(CFG.url, CFG.anonKey, {auth:{persistSession:true, autoRefreshToken:true}});
    const r = await timeout(sb.auth.getSession(), 4000); session = (r.data && r.data.session) || null;
    if (session) ls("lifeos-authed", true);
    else if (ls("lifeos-authed") && Object.keys(store).length){ offlineOk = true; setSync(queue.length ? "Offline · " + queue.length + " waiting" : "Offline · saves here, syncs later"); }
    sb.auth.onAuthStateChange((_e, s) => { const was = !!session; session = s; if (s && !was){ show(); pull(); live(); flush(); } else if (!s) show(); });
    show();
    if (session){ pull(); live(); flush(); }
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", () => { if (document.hidden) return; if (session){ pull(); flush(); } else if (offlineOk) reconnect(); });
  } else if (ls("lifeos-authed") && Object.keys(store).length){
    // The sign-in library didn't load (no signal and not cached yet): run from the cached data, sync on the next online open.
    setSync(queue.length ? "Offline · " + queue.length + " waiting" : "Offline · saves here, syncs later"); show();
  } else {
    if (!Object.keys(store).length){ try{ const r = await fetch("seed.local.json"); if (r.ok){ store = await r.json(); persist(); } }catch(e){} }
    setSync("Preview · not synced"); show();
  }
}
$("login-form").addEventListener("submit", async e => { e.preventDefault();
  if (!sb) return; const r = await sb.auth.signInWithPassword({email:$("login-email").value.trim(), password:$("login-pass").value});
  $("login-toast").textContent = r.error ? "That didn't work: " + r.error.message : ""; });
$("login-new").addEventListener("click", async () => {
  if (!sb) return; const email = $("login-email").value.trim(), password = $("login-pass").value;
  if (!email || password.length < 8){ $("login-toast").textContent = "Type your email and a password of 8 or more characters first."; return; }
  const r = await sb.auth.signUp({email, password});
  $("login-toast").textContent = r.error ? "That didn't work: " + r.error.message : "Account created. Tell Claude, it unlocks your data in a minute.";
});
document.querySelectorAll(".brand").forEach(b => { b.style.cursor = "pointer"; b.title = "Tap to refresh"; b.addEventListener("click", async () => { if (!sb || !session) return; setSync("Refreshing"); await flush(); await pull(); setSync("Up to date"); setTimeout(() => setSync(""), 1200); }); });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
boot();

/* ---------- Statement upload (29 Nov 2026, his ask): read the Revolut export on the phone, keep only monthly totals ---------- */
const ST_CATS = [["Eating out",/restaurant|cafe|café|coffee|joe|juice|salad|burger|pizza|sushi|kebab|bar |brasserie|bistro|uber ?eats|deliveroo|boulangerie|paul|mcdonald|starbucks|cocodile|josam/i],
  ["Groceries",/carrefour|monoprix|lidl|franprix|casino|intermarch|auchan|picard|prepmymeal|boucherie|hoggar|leclerc|spar/i],
  ["Getting around",/uber|lime|bolt|sncf|trainline|lignes|tier|dott|taxi|ryanair|easyjet|airfrance|vueling|bus|metro|ratp|g7/i],
  ["Subscriptions",/spotify|google|youtube|apple|icloud|amazon|prime|netflix|x corp|twitter|strong|revolut premium|openai|claude|anthropic|sfr|free mobile|orange/i],
  ["Health and body",/malmasson|pharmac|doctor|médecin|metropolitan|gym|club|dentist|barber|coiff/i],
  ["Home",/loyer|rent|edf|engie|insurance|assurance/i]];
const stCat = d => (ST_CATS.find(([,r]) => r.test(d)) || ["Other"])[0];
let stMsg = "";
function stLoadLib(){ return window.XLSX ? Promise.resolve() : new Promise((ok, no) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"; s.onload = ok; s.onerror = () => no(new Error("lib")); document.head.appendChild(s); }); }
function stParse(rows){
  const months = {}; let skipped = 0;
  rows.forEach(r => {
    const k = Object.fromEntries(Object.entries(r).map(([a,b]) => [String(a).trim().toLowerCase(), b]));
    const amt = Number(String(k["amount"] ?? "").replace(",", ".")), cur = String(k["currency"] || "EUR").toUpperCase(), state = String(k["state"] || "COMPLETED").toUpperCase();
    const type = String(k["type"] || "").toUpperCase(), prod = String(k["product"] || "Current"), desc = String(k["description"] || "");
    let date = k["completed date"] || k["started date"] || ""; if (date instanceof Date) date = date.toISOString(); date = String(date);
    const mo = (date.match(/\d{4}-\d{2}/) || [""])[0]; if (!mo || !amt || state !== "COMPLETED") return;
    if (cur !== "EUR"){ skipped++; return; }
    if (!/current/i.test(prod)) return;                       // vault and savings moves are not spending
    if (/EXCHANGE|TOPUP/.test(type)) return;
    if (/pocket|vault|savings|invest|trading|to eur|to gbp|exchanged/i.test(desc)) return;
    const M = months[mo] || (months[mo] = {month:mo, spend:0, cats:{}, merch:{}, n:0, refunds:0});
    if (amt < 0){ const v = -amt + Math.abs(Number(String(k["fee"] || 0).replace(",", ".")) || 0), c = stCat(desc), t = desc.replace(/\s+/g," ").trim().slice(0,30);
      M.spend += v; M.cats[c] = (M.cats[c] || 0) + v; const mm = M.merch[t] || (M.merch[t] = {t, v:0, n:0}); mm.v += v; mm.n++; M.n++; }
    else if (/REFUND|CARD_REFUND/.test(type)) { M.spend -= amt; M.refunds += amt; }
  });
  return {months: Object.values(months).map(M => ({month:M.month, spend:Math.round(M.spend), cats:Object.fromEntries(Object.entries(M.cats).map(([a,b]) => [a, Math.round(b)])),
    top:Object.values(M.merch).sort((a,b) => b.v - a.v).slice(0,8).map(x => ({t:x.t, v:Math.round(x.v), n:x.n})), n:M.n, at:nowIso()})), skipped};
}
async function stUpload(file){
  stMsg = "Reading " + file.name + "…"; renderStmt();
  try {
    await stLoadLib();
    const buf = await file.arrayBuffer(), wb = XLSX.read(buf, {type:"array", cellDates:true}), ws = wb.Sheets[wb.SheetNames[0]];
    const res = stParse(XLSX.utils.sheet_to_json(ws, {defval:""}));
    if (!res.months.length){ stMsg = "Couldn't find any euro spending in that file. Export the account statement as Excel or CSV from Revolut and try again."; renderStmt(); return; }
    res.months.forEach(M => set("statements", M.month, M));
    const last = res.months.sort((a,b) => a.month < b.month ? 1 : -1)[0];
    xpTick("stmt-" + last.month, true, {key:"money", label:"Statement uploaded · " + last.month, xp:10}, null);
    stMsg = "Saved " + res.months.length + " month" + (res.months.length > 1 ? "s" : "") + ". Only the totals are kept, not the transactions." + (res.skipped ? " " + res.skipped + " non-euro lines left out." : "");
  } catch(err){ stMsg = "That didn't work (" + (err.message === "lib" ? "no connection to load the reader" : "file not readable") + "). Try the CSV export instead."; }
  renderStmt();
}
function renderStmt(){
  const el = $("mo-stmt"); if (!el) return;
  const m = get("meta","money") || {}, sts = all("statements").sort((a,b) => a.id < b.id ? 1 : -1), s = sts[0];
  const MI = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  let body = '<div class="lab"><span>This month\'s money</span><span>upload at Friday /life</span></div>';
  { const PL = Object.assign({aside:0.30}, m.plan || {}), inv = (m.months || []).slice(-1)[0];
    if (inv){ const id = "sg-" + slug(inv.m + "-" + (inv.y || "")), on = !!get("wins", id);
      const F = Object.assign({sg:4000, buffer:0, me:0}, (m.plan || {}).flat || {}), spare = Math.round(inv.v*(1-PL.aside) - F.sg);
      body += '<div class="row" style="margin-bottom:6px"><span class="t"><b>Flat ' + eur(F.sg) + ' SG → Revolut, automatic on the 12th</b><span>Then automatic: ' + [F.me ? eur(F.me) + ' to Asymmetric Bets on the 13th' : '', (m.plan || {}).invest ? eur(m.plan.invest) + ' into shares on the 15th' : ''].filter(Boolean).join(', ') + '. Nothing to work out.</span></span></div>' +
        (spare > 0 ? '<div class="row" style="margin-bottom:12px"><span class="t"><b>Big month: ' + eur(spare) + ' spare in SG</b><span>' + esc(inv.m) + ' invoice ' + eur(inv.v) + ' after the 30% for tax and the flat move. Leave it or move it to Asymmetric Bets.</span></span><span class="rt"><button class="btn' + (on ? " solid" : "") + '" data-sgmove="' + id + '" style="min-height:32px;padding:4px 12px">' + (on ? "done ✓" : "done") + '</button></span></div>' : spare < 0 ? '<div class="small" style="margin-bottom:12px">Light month: the flat move is ' + eur(-spare) + ' more than 70% of the ' + esc(inv.m) + ' invoice. Fine once in a while, the 30% still covers tax on average.</div>' : ''); } }
  if (s){
    const PL = Object.assign({aside:0.30, invest:0}, m.plan || {}), name = MI[Number(s.id.slice(5,7)) - 1] + " " + s.id.slice(0,4), inv = (m.months || []).slice(-1)[0], invV = inv ? inv.v : 0, net = invV*(1-PL.aside), INV = PL.invest;
    const FL = Object.assign({sg:4000, buffer:0, me:0}, (m.plan || {}).flat || {}), left = FL.sg - s.spend - INV - FL.buffer - FL.me, third = 0, cats = Object.entries(s.cats || {}).sort((a,b) => b[1]-a[1]), hi = Math.max(1, ...cats.map(c => c[1]));
    body += '<h2 style="margin:0 0 4px">' + esc(name) + ': ' + eur(s.spend) + ' spent</h2><div class="small" style="margin-bottom:10px">' + s.n + ' payments · vault moves, exchanges and investing left out</div>' +
      cats.map(([c,v]) => '<div class="row sub"><span class="t">' + esc(c) + '<span style="display:block;height:6px;border-radius:3px;background:var(--ink);opacity:.5;width:' + Math.round(v/hi*100) + '%;margin-top:4px"></span></span><span class="rt">' + eur(v) + '</span></div>').join("") +
      '<details style="margin-top:8px"><summary class="small">Top places</summary>' + (s.top || []).map(t => '<div class="row sub"><span class="t">' + esc(t.t) + '<span>' + t.n + '×</span></span><span class="rt">' + eur(t.v) + '</span></div>').join("") + '</details>' +
      (invV ? '<div class="lab" style="margin-top:14px"><span>Where the rest goes</span><span>' + esc(inv.m) + ' invoice ' + eur(invV) + '</span></div>' +
        '<div class="row sub"><span class="t">Stays in SG for tax (' + Math.round(PL.aside*100) + '%)</span><span class="rt">' + eur(invV*PL.aside) + '</span></div>' +
        '<div class="row sub"><span class="t">Spent</span><span class="rt">' + eur(s.spend) + '</span></div>' +
        (INV ? '<div class="row sub"><span class="t">Invest, recurring buy</span><span class="rt">' + eur(INV) + '</span></div>' : '') +
        '<div class="row"><span class="t"><b>Left in Revolut this month</b><span>after spending and Asymmetric Bets. It stays as cash, your buffer</span></span><span class="rt"><b>' + eur(left) + '</b></span></div>' : "");
  } else body += '<div class="small" style="margin-bottom:10px">Upload a Revolut statement and this shows where the month went, then how to split what\'s left.</div>';
  body += '<label class="btn solid" style="display:inline-flex;align-items:center;margin-top:12px" for="st-file">Upload Revolut statement</label><input id="st-file" type="file" accept=".csv,.xlsx,.xls,text/csv" hidden>' +
    '<div class="small" style="margin-top:8px">Revolut › Statement › Excel or CSV › Save to Files, then upload here. Only monthly totals are saved.</div>' + (stMsg ? '<div class="small" style="margin-top:6px"><b>' + esc(stMsg) + '</b></div>' : "");
  el.innerHTML = body;
}
document.addEventListener("change", e => { if (e.target && e.target.id === "st-file" && e.target.files[0]) stUpload(e.target.files[0]); });
document.addEventListener("click", e => { const g = e.target.closest("[data-sgmove]"); if (g){ xpTick(g.dataset.sgmove, !get("wins", g.dataset.sgmove), {key:"money", label:"Moved pay from SG to Revolut", xp:5}, g); renderStmt(); return; } const b = e.target.closest("[data-split]"); if (!b) return; const id = "split-" + b.dataset.split + "-" + b.dataset.sm;
  xpTick(id, !get("wins", id), {key:"money", label:"Moved this month's half · " + b.dataset.split, xp:5}, b); renderStmt(); });
})();
