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
/* No amounts anywhere but Money (27 Dec 2026, his ask). Money sits behind his PIN; every other screen, and any future note, shows ••• in place of a figure. Display only: his words stay as he wrote them. */
const AMT = /[~≈]?(?:[+−-]\s?)?[€£$]\s?\d(?:[\d.,]*\d)?(?:\s?[kKmM](?![a-z]))?\+?(?:\s?(?:to|–|-)\s?[€£$]?\s?\d(?:[\d.,]*\d)?(?:\s?[kKmM](?![a-z]))?(?!\s?(?:am|pm|h\b|:|months?|days?|weeks?|years?|people)))?|\d(?:[\d.,]*\d)?\s?[kKmM]?\s?(?:€|£|euros?\b|EUR\b|GBP\b|USD\b|pounds\b|dollars?\b)|\d+(?:\s?(?:to|–|-)\s?\d+)?\s?[kK](?= (?:a|per) month)/g;
const noAmt = s => s.replace(AMT, "•••");
function hideAmounts(root){
  const el = root.nodeType === 3 ? root.parentElement : root; if (!el || !el.closest || el.closest("#v-money,script,style,textarea")) return;
  const fix = n => { const t = n.nodeValue; if (!/\d/.test(t) || (n.parentElement && n.parentElement.closest("#v-money,script,style,textarea"))) return; const x = noAmt(t); if (x !== t) n.nodeValue = x; };
  if (root.nodeType === 3) return fix(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) fix(n);
}
new MutationObserver(L => L.forEach(x => x.type === "characterData" ? hideAmounts(x.target) : x.addedNodes.forEach(n => { if (n.nodeType === 1 || n.nodeType === 3) hideAmounts(n); }))).observe(document.body, {childList:true, subtree:true, characterData:true});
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
  store = next; const first = !pulled; pulled = true; persist(); render(); lockDraw(); if (first) nudgeCheck();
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
/* ---------- PIN (27 Dec 2026, his ask: Money only with a code) ----------
   The PIN is his: he picks it in the app, meta/lock holds only a salted hash. It stops someone holding the phone, nothing more. */
let moneyOpen = false, lockWhy = "", lockBuf = "", lockFirst = "", lockMode = "ask", lockMsg = "", pulled = false, filePick = 0;
try { localStorage.removeItem("lifeos-show"); } catch(e){} // private view removed 27 Dec 2026: the eye confused more than it helped
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2,"0")).join("");
async function pinHash(pin, salt){ const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]); return hex(await crypto.subtle.deriveBits({name:"PBKDF2", hash:"SHA-256", salt:new TextEncoder().encode(salt), iterations:200000}, k, 256)); }
const lockDoc = () => { const d = get("meta","lock"); return d && d.hash ? d : null; };
function lockOpen(why){ lockWhy = why; lockBuf = ""; lockFirst = ""; lockMsg = ""; lockMode = lockDoc() && why !== "change" ? "ask" : lockDoc() ? "old" : "new"; $("lock").hidden = false; document.body.classList.add("padon"); lockDraw(); }
function lockClose(){ lockWhy = ""; lockBuf = ""; $("lock").hidden = true; document.body.classList.remove("padon"); }
function lockDraw(){ if (!lockWhy) return; const wait = lockMode === "new" && sb && session && !pulled;
  if (lockMode === "new" && lockDoc() && lockWhy !== "change" && !lockFirst) lockMode = "ask";
  $("lock-h").textContent = lockMode === "new" ? (lockFirst ? "Once more" : "Choose a PIN") : lockMode === "old" ? "Your PIN now" : lockMode === "pass" ? "Reset your PIN" : "Money";
  $("lock-s").textContent = lockMsg || (wait ? "One second, getting your data." : lockMode === "new" ? (lockFirst ? "Type the same four digits" : "Four digits only you know") : lockMode === "pass" ? "Your sign-in password proves it's you" : "Type your PIN");
  [...$("lock-dots").children].forEach((d,i) => d.classList.toggle("on", i < lockBuf.length));
  $("lock-dots").hidden = $("lock-keys").hidden = lockMode === "pass"; $("lock-form").hidden = lockMode !== "pass"; $("lock-forgot").hidden = lockMode === "new" || lockMode === "pass" || !sb;
  $("lock-keys").innerHTML = [1,2,3,4,5,6,7,8,9,"Cancel",0,"⌫"].map(k => '<button type="button" data-lk="' + k + '"' + (typeof k === "string" ? ' class="t"' : "") + (wait && k !== "Cancel" ? " disabled" : "") + (k === "⌫" ? ' aria-label="Delete"' : "") + '>' + k + '</button>').join(""); }
function lockDone(){ const why = lockWhy; lockClose(); if (why === "money"){ moneyOpen = true; show(); } else if (why === "change"){ moneyOpen = true; show(); } }
function lockShake(m){ lockBuf = ""; lockMsg = m; $("lock-dots").classList.remove("no"); void $("lock-dots").offsetWidth; $("lock-dots").classList.add("no"); lockDraw(); }
async function lockFull(){ const pin = lockBuf;
  if (lockMode === "new"){ if (!lockFirst){ lockFirst = pin; lockBuf = ""; lockMsg = ""; lockDraw(); return; }
    if (lockFirst !== pin){ lockFirst = ""; lockShake("They didn't match. Start again."); return; }
    const salt = rid() + rid(); set("meta","lock",{salt, hash:await pinHash(pin, salt), at:nowIso()}); lockDone(); return; }
  const t = ls("lifeos-tries") || {n:0, until:0}; if (t.until > Date.now()){ lockShake("Too many tries. Wait " + Math.ceil((t.until - Date.now())/1000) + " seconds."); return; }
  const d = lockDoc(); if (d && await pinHash(pin, d.salt) === d.hash){ ls("lifeos-tries", {n:0, until:0}); if (lockMode === "old"){ lockMode = "new"; lockBuf = ""; lockMsg = ""; lockDraw(); } else lockDone(); return; }
  const n = t.n + 1; ls("lifeos-tries", {n, until:n % 5 === 0 ? Date.now() + 60000 : 0}); lockShake(n % 5 === 0 ? "Too many tries. Wait a minute." : "Not that one."); }
document.addEventListener("click", e => { const k = e.target.closest("[data-lk]"); if (!k) return; const v = k.dataset.lk;
  if (v === "Cancel"){ const w = lockWhy; lockClose(); if (w === "money"){ location.hash = "#home"; } return; }
  if (v === "⌫"){ lockBuf = lockBuf.slice(0,-1); lockDraw(); return; } if (lockBuf.length >= 4) return; lockMsg = ""; lockBuf += v; lockDraw(); if (lockBuf.length === 4) setTimeout(lockFull, 120); });
document.addEventListener("keydown", e => { if (!lockWhy || lockMode === "pass") return; const b = document.querySelector('[data-lk="' + (e.key === "Backspace" ? "⌫" : e.key === "Escape" ? "Cancel" : /^[0-9]$/.test(e.key) ? e.key : "none") + '"]'); if (b){ e.preventDefault(); b.click(); } });
$("lock-forgot").addEventListener("click", () => { lockMode = "pass"; lockMsg = ""; lockDraw(); });
$("lock-form").addEventListener("submit", async e => { e.preventDefault(); const p = $("lock-pass").value; $("lock-pass").value = ""; if (!sb || !session || !p) return;
  const r = await sb.auth.signInWithPassword({email:session.user.email, password:p}); if (r.error){ lockMsg = "That password didn't work."; lockDraw(); return; }
  ls("lifeos-tries", {n:0, until:0}); lockMode = "new"; lockFirst = ""; lockBuf = ""; lockMsg = ""; lockDraw(); });
$("mo-pin").addEventListener("click", () => lockOpen("change"));
document.addEventListener("click", e => { if (e.target.closest('input[type="file"], label')) filePick = Date.now(); }, true);
document.addEventListener("visibilitychange", () => { if (document.hidden && moneyOpen && Date.now() - filePick > 120000){ moneyOpen = false; show(); } });
function show(){
  let k = (location.hash || "#home").slice(1); if (k === "gifts") k = "people";
  route = VIEWS.includes(k) ? k : "home";
  const authed = !!(sb ? (session || offlineOk) : true);
  $("v-login").hidden = authed;
  $("tabs").hidden = !authed;
  if (route !== "money") moneyOpen = false;
  const locked = authed && route === "money" && !moneyOpen;
  VIEWS.forEach(v => { $("v-" + v).hidden = !authed || v !== route || (v === "money" && locked); });
  if (locked) lockOpen("money"); else if (lockWhy === "money") lockClose();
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
/* The tired test (27 Dec 2026, his ask: "if I was super tired, would I still fill this out?"). Anything he does daily shrinks after two missed
   days in a row and grows one size back after three in a row. Worked out from what he logged, so there is nothing to set. Returns {i: size, to: days left until it grows}. */
function ramp(did, top){ let i = top, miss = 0, run = 0; for (let k = 45; k >= 1; k--){ if (did(addDays(todayIso(), -k))){ miss = 0; if (i < top && ++run >= 3){ i++; run = 0; } } else { run = 0; if (++miss >= 2) i = 0; } } return {i, to:i < top ? 3 - run : 0}; }
function tonightDays(){ return all("tonight").filter(t => t.done).map(t => t.id).sort(); }
function wakeUntil(){ return home().wakeUntil || ""; }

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

  renderOfftime();
  // Quests (only this week's; stale ones hide until Saturday)
  const q = questsNow(), qd = get("quests", mon) || {}, qdone = qd.done || [];
  const fresh = q && q.week && q.week >= localIso(new Date(new Date(mon+"T12:00:00").getTime() - 6*86400000));
  if (q && q.items && q.items.length && fresh){
    $("home-questLab").innerHTML = "<span>This week's quests · " + qdone.length + " of " + q.items.length + "</span><span>+" + (q.bonus || 50) + " if all</span>";
    $("home-quests").innerHTML = q.items.map((it,i) => '<button class="quest' + (qdone.includes(i) ? " done" : "") + '" data-q="' + i + '"><span class="c">' + (qdone.includes(i) ? "✓" : "") + '</span><span class="qt">' + esc(it.t) + (it.m ? '<small class="qlive">' + liveTxt(it.m) + '</small>' : "") + '</span></button>').join("")
      + (qdone.length === q.items.length && !qd.claimed ? '<button class="btn solid" id="home-claim" style="margin-top:10px">Claim the +' + (q.bonus || 50) + ' bonus</button>' : qd.claimed ? '<div class="small" style="margin-top:8px">Bonus claimed.</div>' : "");
  } else { $("home-questLab").textContent = "This week's quests"; $("home-quests").innerHTML = '<div class="empty">New quests arrive with Saturday\'s /life.</div>'; }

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
// Same rule here: one minute when he's been away, two, then the week's full target.
const brNow = () => [1, Math.min(2, brWeek().target), brWeek().target][ramp(d => ((get("daily", d) || {}).breath || 0) >= 1, 2).i];
function brPick(){ const c = brCfg(), bw = brWeek();
  $("br-week").innerHTML = brNow() < bw.target ? "Small on purpose: <b>" + mmss(brNow()) + "</b>. Three days in a row and it grows." : bw.started ? "This week: <b>" + mmss(bw.target) + "</b> a morning · " + bw.days + " of 5 mornings" + (bw.last ? (bw.last.passed ? " · up 10% from last week" : " · holding, last week was " + bw.last.days + " of 5") : "") : "Starts Mon 30 Nov at 3 minutes a morning. 5 mornings in a week, and it goes up 10%.";
  $("br-pats").innerHTML = Object.entries(BR_PAT).map(([k,v]) => '<button class="chip' + (c.p === k ? " on" : "") + '" data-brp="' + k + '"><b>' + v.n + '</b><span class="small"> ' + v.d + '</span></button>').join("");
  $("br-mins").innerHTML = '<button class="chip' + (c.m === "wk" ? " on" : "") + '" data-brm="wk">Today · ' + mmss(brNow()) + '</button>' + [5,10].map(m => '<button class="chip' + (c.m === m ? " on" : "") + '" data-brm="' + m + '">' + m + ' min</button>').join("") + '<button class="chip' + (c.snd ? " on" : "") + '" data-brs="1">' + (c.snd ? "🔊 Sound on" : "🔇 Sound off") + '</button>';
  $("br-setup").hidden = false; $("br-after").hidden = true; $("br-run").hidden = true; $("br-word").textContent = "Ready"; $("br-left").textContent = ""; $("br-orb").style.transitionDuration = "0s"; $("br-orb").classList.remove("big"); }
function brOpen(){ brPick(); $("bsheet").hidden = false; }
async function brGo(){ const c = brCfg(), pat = BR_PAT[c.p].ph, mins = c.m === "wk" ? brNow() : Number(c.m) || 3; $("br-setup").hidden = true; $("br-run").hidden = false;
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
    if (!done.includes("breath")) done.push("breath");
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
/* Edit win buttons */
let editRows = null;
function sheetRender(){ $("sheet-rows").innerHTML = editRows.map((w,i) => '<div class="er"><input class="field" data-ei="' + i + '" data-ef="label" value="' + esc(w.label) + '" aria-label="Win name"><input class="field" data-ei="' + i + '" data-ef="xp" value="' + esc(w.xp) + '" inputmode="numeric" aria-label="XP"><button class="x" data-edel="' + i + '" aria-label="Remove ' + esc(w.label) + '">×</button></div>').join(""); }
$("sheet-rows").addEventListener("input", e => { const i = e.target.dataset.ei; if (i == null) return; editRows[i][e.target.dataset.ef] = e.target.dataset.ef === "xp" ? (Number(e.target.value)||0) : e.target.value; });
$("sheet-rows").addEventListener("click", e => { const d = e.target.closest("[data-edel]"); if (d){ editRows.splice(Number(d.dataset.edel),1); sheetRender(); } });
$("sheet-add").addEventListener("click", () => { editRows.push({key:"c" + rid().slice(0,6), label:"New win", xp:10}); sheetRender(); const f = $("sheet-rows").querySelectorAll("[data-ef=label]"); f[f.length-1].select(); });
function closeSheet(){ if (editRows){ saveButtons(editRows.filter(w => String(w.label).trim()).map(w => ({key:w.key || "c" + rid().slice(0,6), label:String(w.label).trim(), xp:Number(w.xp)||0}))); editRows = null; } $("sheet").hidden = true; }
$("sheet-done").addEventListener("click", closeSheet);
$("sheet").addEventListener("click", e => { if (e.target.id === "sheet") closeSheet(); });

/* ---------- Tonight ---------- */
/* His own line opens it, then one question at a time on one blank page, like Think (27 Dec 2026, his pick of three). A new line is a new entry; the first five of each count, +2 a line. */
const TNQ = [["wins", "What went right today?", "Even something small"], ["grateful", "What are you grateful for?", "A person, a moment, a meal"], ["be", "Who do you want to be?", "I am…"]];
let tnDraft = null, tnTimer = 0, tnStep = -1;
const tnLines = a => (a || []).filter(x => x && x.trim());
const tnCount = () => TNQ.reduce((s, q) => s + Math.min(5, tnLines(tnDraft[q[0]]).length), 0);
// How many of each tonight: 3, 4 or 5. "One of each" is his button for the really tired nights, for that night only.
const tnRamp = () => ramp(d => { const t = get("tonight", d); return !!t && (t.done || TNQ.some(q => tnLines(t[q[0]]).length)); }, 2);
const tnTired = () => ls("lifeos-tired") === todayIso(), tnSize = () => tnTired() ? 1 : 3 + tnRamp().i, NW = ["zero","one","two","three","four","five"];
function tnLoad(){ const d = todayIso(), doc = tonightDoc(d); if (!tnDraft || tnDraft.date !== d || (tnStep < 0 && !tnTimer)) tnDraft = {date:d, wins:(doc.wins || []).slice(), grateful:(doc.grateful || []).slice(), be:(doc.be || []).slice()}; }
// The line on tonight's notification if one was sent, so the two match; otherwise one of his own, a different one each day.
function tnLine(){
  const p = get("meta","push") || {}, L = p.lines || [], sent = p.sent || {}, now = L.filter(x => sent[x.t] && localIso(new Date(sent[x.t])) === todayIso()).sort((a,b) => sent[b.t].localeCompare(sent[a.t]))[0]; if (now) return {x:now.t, d:now.d};
  const seen = new Set(), P = all("tonight").sort((a,b) => a.id.localeCompare(b.id)).flatMap(t => tnLines(t.be).filter(x => x.trim().length > 7).map(x => ({x:x.trim(), d:t.id}))).filter(o => o.d < todayIso() && !seen.has(o.x.toLowerCase()) && seen.add(o.x.toLowerCase()));
  return P.length ? P[Math.floor(new Date(todayIso() + "T12:00:00") / 86400000) % P.length] : null;
}
function renderTonight(){
  tnLoad(); const d = todayIso(), doc = tonightDoc(d), n = tonightDays().length, l = tnLine();
  $("tn-date").textContent = dayName(d); nudgeDraw();
  $("tn-line").textContent = l ? l.x : "What went right today?"; $("tn-from").textContent = l ? new Date(l.d + "T12:00:00").toLocaleDateString("en-GB",{day:"numeric",month:"long"}) : "";
  { const z = tnSize(), R = tnRamp(); $("tn-size").textContent = doc.done ? "" : tnTired() ? "One win, one thanks, one line about who you want to be." : NW[z][0].toUpperCase() + NW[z].slice(1) + " of each" + (R.to ? ". " + NW[R.to][0].toUpperCase() + NW[R.to].slice(1) + (R.to === 1 ? " more night" : " nights in a row") + " and it grows to " + NW[z+1] + "." : ". You're on a run."); $("tn-tired").hidden = !!doc.done; $("tn-tired").textContent = tnTired() ? "Actually, I've got more in me" : "Tired? Just one of each"; }
  $("tn-start").textContent = doc.done ? "Saved ✓ Add to it" : tnCount() ? "Carry on" : "Start tonight";
  $("tn-day").textContent = n === 1 ? "1 so far" : n + " so far";
  $("tn-past").innerHTML = all("tonight").filter(t => t.id !== d && TNQ.some(q => tnLines(t[q[0]]).length)).sort((a,c) => c.id.localeCompare(a.id)).slice(0,7).map(t => '<details class="past"><summary class="row"><span class="t">' + esc(dayName(t.id)) + '<span>' + tnLines(t.wins).length + ' wins · ' + tnLines(t.grateful).length + ' grateful</span></span><span>›</span></summary><div class="small pastlist">' + [["Wins", t.wins], ["Grateful for", t.grateful], ["Who I want to be", t.be]].filter(([,L]) => tnLines(L).length).map(([k,L]) => '<b>' + k + '</b>' + tnLines(L).map(x => '<div class="pl">· ' + esc(x) + '</div>').join("")).join("") + '</div></details>').join("") || '<div class="empty">Your past nights show here.</div>';
}
function tnSave(){ clearTimeout(tnTimer); tnTimer = 0; const d = tnDraft.date, cur = get("tonight", d) || {}; if (["wins","grateful","be"].every(k => JSON.stringify(tnLines(cur[k])) === JSON.stringify(tnLines(tnDraft[k])))) return; set("tonight", d, Object.assign({}, cur, {date:d, wins:tnLines(tnDraft.wins), grateful:tnLines(tnDraft.grateful), be:tnLines(tnDraft.be), at:nowIso()})); }
function tnFit(){ const v = window.visualViewport, p = $("tnf"); if (!v || p.hidden) return; p.style.height = v.height + "px"; p.style.top = v.offsetTop + "px"; p.classList.toggle("kb", v.height < innerHeight - 120); }
if (window.visualViewport){ visualViewport.addEventListener("resize", tnFit); visualViewport.addEventListener("scroll", tnFit); }
function tnHint(){ if (tnStep > 2) return; const n = tnLines(tnDraft[TNQ[tnStep][0]]).length, all5 = tnCount(); { const z = tnSize(); $("tnf-hint").innerHTML = n >= z ? '<em>' + n + " ✓ That's enough</em>" : n ? n + " of " + z : z === 1 ? "One is enough" : z + " is enough, one per line"; } $("tnf-next").textContent = tnStep < 2 ? "Next" : all5 ? "Save tonight · +" + 2 * all5 : "Save tonight"; }
// Called straight from a tap, so the keyboard opens at once and stays up from one question to the next.
function tnGo(i){
  tnStep = i; const end = i > 2, t = $("tnf-t"); $("tnf").hidden = false; document.body.classList.add("padon"); tnFit();
  $("tnf").classList.toggle("done", end); $("tnf-end").hidden = !end; t.hidden = $("tnf-q").hidden = $("tnf-hint").hidden = end;
  [...$("tnf-dots").children].forEach((x,k) => x.classList.toggle("on", k <= i)); $("tnf-n").textContent = end ? "" : (i + 1) + " of 3"; $("tnf-back").textContent = i === 0 ? "Close" : "Back"; $("tnf-back").style.visibility = end ? "hidden" : "";
  if (end){ t.blur(); $("tnf-next").textContent = "Done"; return; }
  const [k, q, ph] = TNQ[i], last = k === "be" ? tnLines((all("tonight").filter(x => x.id < tnDraft.date && tnLines(x.be).length).sort((a,c) => c.id.localeCompare(a.id))[0] || {}).be) : [];
  $("tnf-q").textContent = q; t.setAttribute("aria-label", q); t.placeholder = last.length ? last.slice(0, tnSize()).map(x => x.trim()).join("\n") : ph; t.value = tnLines(tnDraft[k]).join("\n"); t.focus({preventScroll:true}); t.setSelectionRange(t.value.length, t.value.length); t.scrollTop = 0; tnHint();
}
function tnClose(){ if (tnStep >= 0 && tnTimer) tnSave(); tnStep = -1; $("tnf-t").blur(); $("tnf").hidden = true; document.body.classList.remove("padon"); render(); }
$("tn-start").addEventListener("click", () => ynFirst(() => tnGo(0)));
$("tn-tired").addEventListener("click", () => { const on = !tnTired(); ls("lifeos-tired", on ? todayIso() : ""); renderTonight(); if (on) ynFirst(() => tnGo(0)); });
$("tnf-back").addEventListener("click", () => { tnSave(); if (tnStep <= 0) tnClose(); else tnGo(tnStep - 1); });
$("tnf-t").addEventListener("input", e => { if (tnStep < 0 || tnStep > 2) return; tnDraft[TNQ[tnStep][0]] = e.target.value.split("\n"); tnHint(); clearTimeout(tnTimer); tnTimer = setTimeout(tnSave, 700); });
document.addEventListener("visibilitychange", () => { if (document.hidden && tnTimer) tnSave(); });
window.addEventListener("hashchange", () => { if (tnStep >= 0 && route !== "tonight") tnClose(); });
$("tnf-next").addEventListener("click", () => {
  if (tnStep > 2){ tnClose(); location.hash = "#home"; return; }
  if (tnStep < 2){ tnSave(); tnGo(tnStep + 1); return; }
  const d = tnDraft.date, n = tnCount(), cur = get("tonight", d) || {};
  if (!n){ $("tnf-hint").textContent = "Write one line first, even a small one."; return; }
  clearTimeout(tnTimer); tnTimer = 0; const wid = "tonight-" + d, old = cur.win && cur.win !== wid ? get("wins", cur.win) : null, prev = cur.xp != null ? cur.xp : (old ? Number(old.xp) || 0 : 0), xp = Math.max(2*n, prev), gain = xp - prev;
  if (old) del("wins", cur.win);
  set("wins", wid, {key:"tonight", label:"Tonight · " + n + " lines", xp, date:d, at:nowIso(), synced:false});
  set("tonight", d, Object.assign({}, cur, {date:d, wins:tnLines(tnDraft.wins), grateful:tnLines(tnDraft.grateful), be:tnLines(tnDraft.be), done:true, xp, at:nowIso()}));
  const N = tonightDays().length; $("tnf-sum").textContent = N + (N === 1 ? " night" : " nights") + " written. Phone down, sleep well.";
  tnGo(3); if (gain > 0) pop(gain, $("tnf-next"));
});

/* ---------- Evening nudge (27 Dec 2026, his yes) ----------
   One notification at 20:30 carrying a line he wrote himself, only on nights Tonight isn't written. Sent by the tonight-nudge function; this part only turns it on for this phone. */
const PUSH_KEY = "BC__axCPawlhZYZnO_6SsEq8amzY7CgsHPgmz5wWwW9yrGIg91z2GQOzTASVrmisBevGaYG9XC6PHv4Gk9FLr6Y";
const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isIos = /iPhone|iPad/.test(navigator.userAgent), fromIcon = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
let nudgeSub = null, nudgeMsg = "", nudgeBusy = false, nudgeKnown = false; // known: this phone has been checked, so the card never flashes up when it is already on
const nudgeId = s => "p-" + s.endpoint.replace(/[^A-Za-z0-9]/g, "").slice(-24);
const keyBytes = s => Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0));
function nudgeDraw(){
  const on = !!nudgeSub, no = canPush && Notification.permission === "denied", icon = canPush && !(isIos && !fromIcon), toast = nudgeMsg ? '<div class="toast" aria-live="polite">' + esc(nudgeMsg) + '</div>' : "";
  const card = '<section class="panel nudge"><div class="serif">Your own words, at 20:30</div><p>' + (no ? "Your iPhone is blocking it. Open Settings, Notifications, Life OS, and allow them. Not in that list? Tell Claude." : !icon ? "Open Life OS from its icon on your Home Screen to turn this on." : "One line you wrote yourself, only on nights you haven't written yet. Your iPhone will ask, tap Allow.") + '</p>' +
    (no || !icon ? "" : '<button type="button" class="btn solid" data-nudge="on"' + (nudgeBusy ? " disabled" : "") + '>' + (nudgeBusy ? "One second" : "Turn it on") + '</button>') + '</section>';
  const t = $("tn-nudge"), hm = $("home-nudge"), known = nudgeKnown || !sb;
  t.hidden = !known || (!canPush && !isIos); t.innerHTML = (on ? '<div class="nudgeon"><span>🌙 20:30, your own words</span><button type="button" data-nudge="off">Turn off</button></div>' : card) + toast;
  // On Home only until it's on, then it leaves for good.
  hm.hidden = !known || !icon || (on && !nudgeMsg); hm.innerHTML = (on ? "" : card) + toast;
}
async function nudgeKeep(){ const j = nudgeSub.toJSON(); const r = await sb.from("docs").upsert({col:"push", id:nudgeId(nudgeSub), data:{endpoint:j.endpoint, keys:j.keys, at:nowIso()}}); if (r.error) throw r.error; }
async function nudgeOn(){
  nudgeMsg = ""; const p = await Notification.requestPermission(); // must be the first thing after the tap, or iOS ignores it
  if (p !== "granted"){ nudgeMsg = p === "denied" ? "" : "Not turned on. Tap again when you're ready."; nudgeDraw(); return; }
  if (!sb || !session){ nudgeMsg = "You need to be online for this one."; nudgeDraw(); return; }
  nudgeBusy = true; nudgeDraw(); let fresh = null;
  try {
    const reg = await navigator.serviceWorker.ready;
    fresh = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:keyBytes(PUSH_KEY)});
    nudgeSub = fresh; await nudgeKeep();
    const r = await sb.functions.invoke("tonight-nudge", {body:{hello:true}});
    nudgeMsg = !r.error && r.data && r.data.ok ? "On. The first one is on its way now." : "It's on, but the first one didn't send. Tell Claude.";
  } catch(e){ if (fresh) fresh.unsubscribe().catch(() => {}); nudgeSub = null; nudgeMsg = "That didn't work. Try once more, then tell Claude."; }
  nudgeBusy = false; nudgeDraw();
}
async function nudgeOff(){ const s = nudgeSub; if (!s) return; nudgeSub = null; nudgeMsg = "Off."; del("push", nudgeId(s)); nudgeDraw(); try { await s.unsubscribe(); } catch(e){} }
document.addEventListener("click", e => { const b = e.target.closest("[data-nudge]"); if (b) (b.dataset.nudge === "on" ? nudgeOn : nudgeOff)(); });
async function nudgeCheck(){ if (!canPush || !session){ nudgeKnown = true; nudgeDraw(); return; } try { const reg = await navigator.serviceWorker.ready; nudgeSub = await reg.pushManager.getSubscription(); nudgeKnown = true; nudgeDraw(); if (nudgeSub && !get("push", nudgeId(nudgeSub))) await nudgeKeep(); } catch(e){} nudgeKnown = true; nudgeDraw(); }
if (canPush) navigator.serviceWorker.addEventListener("message", e => { if (e.data && e.data.go) location.hash = e.data.go; });

/* ---------- Health ---------- */
function weekDays(){ const m = dayNow(); m.setDate(m.getDate() - ((m.getDay()+6)%7)); return [...Array(7)].map((_,i) => { const d = new Date(m); d.setDate(m.getDate()+i); return d; }); }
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
function renderRun(){ const r = get("meta","run"); if (!r || !r.plan){ $("hr-run").hidden = true; return; } $("hr-run").hidden = false;
  const today = todayIso(), wkI = Math.max(0, r.plan.findIndex((w,i) => !r.plan[i+1] || r.plan[i+1].mon > today)), w = r.plan[wkI], pc = runPaces(r);
  const days = Math.round((new Date(r.race + "T12:00:00") - new Date(today + "T12:00:00"))/86400000), runs = all("wins").filter(x => x.key === "run" && x.run);
  const fill = t => String(t).replace(/\{(easy|tempo|fast|goal)\}/g, (_,k) => pc[k]);
  $("hr-run-s").textContent = w.runs.filter(x => runs.some(y => y.run === x.id)).length + " of " + w.runs.length + " this week";
  if (document.activeElement && document.activeElement.closest && document.activeElement.closest("#body-run input, #body-run select")) return;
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
    if (d){ del("wins", d.id); return; } add("wins", {key:"run", label:"Run · " + x.t, run:x.id, xp:20, date:todayIso(), at:nowIso(), synced:false}); pop(20, t); wonCheck(); return; }
  if (e.target.closest("[data-runx]")){ const b = e.target.closest("[data-runx]"), wid = add("wins", {key:"run", label:"Run · extra", xp:20, date:todayIso(), at:nowIso(), synced:false}); pop(20, b); toast($("body-toast"), "Extra run logged. +20 XP", () => del("wins", wid)); return; }
  const sv = e.target.closest("[data-rsave]");
  if (sv){ const k = sv.dataset.rsave, v = (document.querySelector('[data-rtime="' + k + '"]') || {}).value || "";
    if (!secOf(v)){ toast($("body-toast"), "Type it as minutes:seconds, like 24:40."); return; }
    update("meta","run", k === "race" ? {raceTime:v.trim()} : {tt5k:v.trim(), ttDate:todayIso()}); toast($("body-toast"), k === "race" ? "Race time saved." : "5K saved. Every pace in the plan just updated."); }
});
/* Health is three rings, his own B: train, eat, sleep (27 Dec 2026: "the health one is not that stimulating"). Close all three = the day is won, and B ticks itself on Home. */
const MEALS = ["breakfast","lunch","dinner"], TES = [["train","Train","#ff9f68",104],["eat","Eat","#6dffb0",80],["sleep","Sleep","#2fb594",56]];
const SESS = ["gym","run","padel"];
function tes(d){ const f = get("fuel", d) || {}; return {train:all("wins").some(w => SESS.includes(w.key) && w.date === d) ? 1 : 0, eat:MEALS.filter(m => f[m]).length / 3, sleep:f.slept ? 1 : 0}; }
const ringSvg = (v, big) => '<svg viewBox="-120 -120 240 240" aria-hidden="true">' + TES.map(([k,,c,r0]) => { const L = 2*Math.PI*r0; return '<circle r="' + r0 + '" fill="none" stroke="' + c + '" stroke-opacity=".16" stroke-width="' + (big ? 19 : 21) + '"/>' + (v[k] ? '<circle class="rg" r="' + r0 + '" fill="none" stroke="' + c + '" stroke-width="' + (big ? 19 : 21) + '" stroke-linecap="round" transform="rotate(-90)" stroke-dasharray="' + L.toFixed(1) + '" stroke-dashoffset="' + (L * (1 - v[k])).toFixed(1) + '" style="--L:' + L.toFixed(1) + '"/>' : ""); }).join("") + '</svg>';
let heroSig = "";
function bodyHero(b, gyms, wk){ const t = todayIso(), r = get("meta","run"), v = tes(t), runs = all("wins").filter(x => x.key === "run" && x.run), n = TES.filter(x => v[x[0]] >= 1).length;
  const w = r && r.plan ? r.plan[Math.max(0, r.plan.findIndex((x,i) => !r.plan[i+1] || r.plan[i+1].mon > t))] : null, nr = w && t <= r.race ? w.runs.find(x => !runs.some(y => y.run === x.id)) : null, pc = r && r.plan ? runPaces(r) : {}, dl = r ? daysTo(r.race) : -1;
  if (n < 3 && get("wins", "daywon-" + t)){ del("wins", "daywon-" + t); if (/train|sleep/i.test(abz().b || "")) update("meta","abz",{done:""}); }
  const sub = {train:v.train ? "done" : "today", eat:Math.round(v.eat*3) + " of 3 meals", sleep:v.sleep ? "slept well" : "last night"}, sig = JSON.stringify(v);
  const html = '<div class="rings' + (n === 3 ? " won" : "") + '">' + ringSvg(v, true) + '<div class="rc"><b>' + (n === 3 ? "🔥" : n + "/3") + '</b></div></div><div class="rgh">' + (n === 3 ? "Day won." : n === 2 ? "One ring to go." : n === 1 ? "One closed. Keep going." : "Close your three.") + '</div>' +
    '<div class="tesb">' + TES.map(([k,l,c]) => '<button type="button" data-tes="' + k + '" class="' + (v[k] >= 1 ? "on" : "") + '" style="--c:' + c + '"><b>' + l + '</b><span>' + sub[k] + '</span></button>').join("") + '</div>';
  if (sig !== heroSig || !$("body-today").firstChild){ $("body-today").innerHTML = html; $("body-today").classList.toggle("fresh", route === "body"); heroSig = sig; }
  const p0 = r && r.plan ? daysTo(r.plan[0].mon) : 0, prog = dl >= 0 && p0 < dl ? Math.max(0, Math.min(1, -p0 / (dl - p0))) : 1, X = 10 + prog*280, Y = x => 46 - 22*Math.sin((x-10)/280*Math.PI*2.2) - (x-10)/280*8, pts = a => Array.from({length:41}, (_,i) => 10 + i*a/40).map((x,i) => (i ? "L" : "M") + x.toFixed(1) + " " + Y(x).toFixed(1)).join("");
  $("body-nums").innerHTML = dl < 0 ? "" : '<section class="panel road"><div class="roadh"><b>' + (dl === 0 ? "Race day" : dl + " days") + '</b><span>to the 10K · Sun 10 Jan</span></div><svg viewBox="0 0 310 86" aria-hidden="true"><path d="' + pts(280) + '" fill="none" stroke="currentColor" stroke-opacity=".2" stroke-width="5" stroke-linecap="round"/><path d="' + pts(prog*280) + '" fill="none" stroke="#6dffb0" stroke-width="5" stroke-linecap="round"/><text x="296" y="' + (Y(290)-8).toFixed(0) + '" font-size="20" text-anchor="middle">🏁</text><text x="' + (-X).toFixed(0) + '" y="' + (Y(X)-6).toFixed(0) + '" font-size="24" text-anchor="middle" transform="scale(-1,1)">🏃</text></svg>' +
    (nr && !v.train ? '<div class="nx"><span><b>' + esc(nr.t.replace(/, or a run club$/, "")) + '</b><span>' + esc(String(nr.d).replace(/\{(easy|tempo|fast|goal)\}/g, (_,k) => pc[k]).split(". ")[0].replace(/\.$/, "")) + '</span></span>' + (nr.tt || nr.race ? '<button class="btn solid" data-hopen="hr-run">Log time</button>' : '<button class="btn solid" data-run="' + esc(nr.id) + '">Did it</button>') + '</div>' : "") + '</section>'; }
function wonCheck(){ const v = tes(todayIso()); if (v.train < 1 || v.eat < 1 || v.sleep < 1) return; const id = "daywon-" + todayIso(); if (get("wins", id)) return;
  xpTick(id, true, {key:"daywon", label:"Day won: train, eat, sleep", xp:10}, $("body-today")); const z = abz(); if (/train|sleep/i.test(z.b || "") && z.done !== todayIso()) update("meta","abz",{done:todayIso()}); }
document.addEventListener("click", e => { const b = e.target.closest("[data-tes]"); if (!b) return; const k = b.dataset.tes, d = todayIso(), v = tes(d);
  if (k === "train"){ if (v.train){ toast($("body-toast"), "Already in for today."); return; } $("trsheet").hidden = false; return; }
  const cur = Object.assign({}, get("fuel", d) || {}, {date:d});
  if (k === "sleep"){ cur.slept = !cur.slept; set("fuel", d, cur); xpTick("slept-" + d, cur.slept, {key:"slept", label:"Slept well", xp:5}, b); }
  else { const m = MEALS.find(x => !cur[x]); if (m){ cur[m] = true; set("fuel", d, cur); xpTick("fuel-" + m + "-" + d, true, {key:"fuel", label:"Fuel · " + m[0].toUpperCase() + m.slice(1), xp:2}, b); toast($("body-toast"), m[0].toUpperCase() + m.slice(1) + " in.", () => { const c = Object.assign({}, get("fuel", d)); c[m] = false; set("fuel", d, c); xpTick("fuel-" + m + "-" + d, false, {}, null); }); } else { $("hr-food").open = true; $("hr-food").scrollIntoView({behavior:"smooth", block:"center"}); } }
  wonCheck(); });
$("trsheet").addEventListener("click", e => { if (e.target.id === "trsheet" || e.target.closest("[data-trx]")){ $("trsheet").hidden = true; return; } const b = e.target.closest("[data-trk]"); if (!b) return; $("trsheet").hidden = true;
  if (b.dataset.trk === "log"){ gymOpen(-1); return; }
  const k = b.dataset.trk, nm = {gym:"Gym", run:"Run", padel:"Padel"}[k], wid = add("wins", {key:k, label:nm, xp:20, date:todayIso(), at:nowIso(), synced:false}); pop(20, $("body-today")); toast($("body-toast"), nm + " in. +20", () => del("wins", wid)); wonCheck(); });
document.addEventListener("click", e => { const h = e.target.closest("[data-hopen]"); if (!h) return; const d = $(h.dataset.hopen); d.open = true; setTimeout(() => d.scrollIntoView({behavior:"smooth", block:"start"}), 40); });
/* Gym, his way (27 Dec 2026: "come up with basically my own thing"). Any exercise, one weight, reps set by set. One doc per day: sets/gym-<date> {date, at, ex:[{n, kg, r:[12,10,8], reps, m?}]}.
   The body lights up where he trained this week. The old fixed plan form was never used once; its exercises live on as suggestions. */
const MUS = [["shoulders","Shoulders"],["chest","Chest"],["biceps","Biceps"],["triceps","Triceps"],["back","Back"],["abs","Abs"],["glutes","Glutes"],["quads","Quads"],["hams","Hamstrings"],["calves","Calves"]], mNameG = Object.fromEntries(MUS);
const MRX = [[/leg raise|crunch|plank|\babs?\b|sit.?up|core|hollow/i,["abs"]],[/calf|calves/i,["calves"]],[/leg curl|hamstring|nordic/i,["hams"]],[/romanian|\brdl\b|deadlift/i,["hams","glutes","back"]],[/hip thrust|glute|kickback/i,["glutes"]],[/squat|lunge|leg press|leg ext|step.?up/i,["quads","glutes"]],
  [/face pull|rear delt|reverse fly/i,["shoulders","back"]],[/lat(eral)?s? ?raise|front raise|shoulder|military|overhead|arnold|upright|\bohp\b/i,["shoulders"]],[/tricep|push.?down|skull|\bdips?\b|close.?grip/i,["triceps"]],[/curl|bicep/i,["biceps"]],[/bench|chest|\bfly|flies|flye|push.?up|press.?up|incline|\bpec/i,["chest","triceps"]],[/row|pull.?down|pull.?up|chin.?up|\blats?\b|\bback\b/i,["back","biceps"]]];
const musOf = e => { if (e.m && e.m.length) return e.m; const out = []; MRX.forEach(([x,m]) => { if (x.test(e.n || "") && (!out.length || /\+|&| and /.test(e.n))) m.forEach(y => { if (!out.includes(y)) out.push(y); }); }); return out; };
const gymId = () => "gym-" + todayIso(), gymDoc = () => get("sets", gymId()) || {ex:[]}, repsOf = e => e.r || (e.reps != null ? [e.reps] : []);
const lastEx = (n, before) => { const k = String(n || "").trim().toLowerCase(); if (!k) return null; for (const s of all("sets").filter(x => x.date < before).sort((a,b) => String(b.date).localeCompare(String(a.date)))){ const e = (s.ex || []).find(x => String(x.n).toLowerCase() === k); if (e) return Object.assign({date:s.date}, e); } return null; };
function gymLoad(isos){ const L = {}; all("sets").filter(s => isos.includes(s.date)).forEach(s => (s.ex || []).forEach(e => { const n = repsOf(e).length; musOf(e).forEach((m,i) => { L[m] = (L[m] || 0) + (i ? n/2 : n); }); })); return L; }
function bodySvg(L, now){
  const g = (m, d) => { const v = L[m] || 0; return '<g class="mu' + (v ? " on" : "") + (now.includes(m) ? " now" : "") + '" style="--o:' + (v ? (.45 + .55 * Math.min(1, v/9)).toFixed(2) : 0) + '">' + d + '<g transform="scale(-1,1)">' + d + '</g></g>'; };
  const b = d => '<g class="mu">' + d + '<g transform="scale(-1,1)">' + d + '</g></g>', p = d => '<path d="' + d + '"/>';
  const head = '<ellipse class="hd" cx="0" cy="15" rx="10.5" ry="13"/>' + b(p("M0 29 L6 28 Q7 35 17 38 L0 40Z")), fore = b(p("M37 88 Q46 88 47 98 Q49 112 47 125 Q44 129 41 125 Q36 106 37 88Z") + p("M41.5 129 Q46 128 47.5 132 Q48 141 44 143 Q40 141 41.5 129Z")), foot = b(p("M9 244 L18 244 Q22 250 20 253 L8 253Z"));
  const delt = "M19 39.5 Q32 37 36.5 47 Q39 55 37 63 Q31 60 28 53 Q25 45 19 39.5Z", arm = "M30 60 Q37 64 40 72 Q42 80 40.5 86 L35 86.5 Q29 76 30 60Z";
  const front = head + g("shoulders", p(delt)) + g("chest", p("M1.2 43 Q12 39 19 42.5 Q26 49 27.5 57 Q21 67 10 65.5 Q3 65 1.2 61Z")) + g("biceps", p(arm)) + fore +
    g("abs", p("M1.2 69 L10 68.5 Q12 73 10.8 77.5 L1.2 78Z") + p("M1.2 80.5 L10.8 80 Q12 84.500 10.8 89 L1.2 89.500Z") + p("M1.2 92 L10.6 91.5 Q11.500 97 10 102 L1.2 103Z") + p("M1.2 105.5 L9.500 104.500 Q8.500 116 1.2 123Z")) + b(p("M13.5 69 Q21 68 25.5 62 Q26 80 21.500 95 Q22 103 24.500 109 Q17 112 12.500 107 Q14.500 88 13.500 69Z")) +
    g("quads", p("M3 127 Q12 117 25 113 Q32 135 27.500 160 Q25 176 21 183 L11 183 Q3 160 3 127Z")) + b(p("M11 187 L21 187 Q25 200 22 217 Q20 234 17.500 241 L11 241 Q8 215 11 187Z")) + foot;
  const back = head + g("shoulders", p(delt)) + g("back", p("M1.2 43 Q10 42 18 42.500 Q27 50 28.500 60 Q27 78 18 94 Q10 98 1.2 99Z")) + g("triceps", p(arm)) + fore + b(p("M1.2 102 Q12 101 19.500 97 Q21 103 24 109 Q12 108 1.2 114Z")) +
    g("glutes", p("M1.500 118 Q12 110 25 113 Q30 128 25.500 139 Q13 146 2 139Z")) + g("hams", p("M3 144 Q14 148 27.500 142 Q29 160 21.500 184 L11.500 184 Q4 165 3 144Z")) + g("calves", p("M11 188 L21.500 188 Q27 201 22.500 219 Q20 233 17.500 241 L11.500 241 Q6 212 11 188Z")) + foot;
  return '<svg class="bmap" viewBox="0 0 240 258" role="img" aria-label="Muscles trained this week"><g transform="translate(60,0)">' + front + '</g><g transform="translate(180,0)">' + back + '</g></svg>';
}
const joinAnd = a => a.length < 2 ? a.join("") : a.slice(0,-1).join(", ") + " and " + a[a.length-1];
let gymSig = "";
function renderGym(){
  const D = gymDoc(), isos = weekDays().map(localIso), L = gymLoad(isos), ex = D.ex || [], now = [...new Set(ex.flatMap(e => musOf(e).slice(0,1)))], names = Object.entries(L).filter(x => x[1] >= 2).sort((a,b) => b[1] - a[1]).map(x => mNameG[x[0]].toLowerCase()).slice(0,3);
  const days = new Set(all("sets").filter(s => isos.includes(s.date) && (s.ex || []).length).map(s => s.date)).size, cap = t => t[0].toUpperCase() + t.slice(1), top = now.map(m => mNameG[m].toLowerCase());
  const row = (e,i) => { const R = repsOf(e), mx = Math.max(12, ...R), l = lastEx(e.n, todayIso()), up = l && ((e.kg || 0) > (l.kg || 0) || ((e.kg || 0) === (l.kg || 0) && R.reduce((a,b) => a+b, 0) > repsOf(l).reduce((a,b) => a+b, 0)));
    return '<button type="button" class="gex" data-gex="' + i + '"><span class="gt"><b>' + esc(e.n) + '</b><span>' + (e.kg ? esc(e.kg) + " kg" : "Bodyweight") + (up ? ' · <em>▲ better than last time</em>' : "") + '</span></span><span class="gbars">' + R.map(n => '<i style="height:' + Math.round(20 + 28 * n/mx) + 'px">' + esc(n) + '</i>').join("") + '</span></button>'; };
  const html = '<div class="lab"><span>Gym</span><span>' + (days ? days + (days === 1 ? " day" : " days") + " this week" : "this week") + '</span></div>' + bodySvg(L, now) +
    '<div class="rgh gh">' + (ex.length ? (top.length ? cap(joinAnd(top.slice(0,3))) + ", done." : "Session in.") : names.length ? cap(joinAnd(names)) + " lit." : "Light it up.") + '</div>' +
    ex.map(row).join("") + '<button type="button" class="btn' + (ex.length ? "" : " solid") + '" data-gadd="1" style="width:100%;margin-top:14px">' + (ex.length ? "+ Another exercise" : "+ Add what I did") + '</button>';
  if (html !== gymSig || !$("body-gym").firstChild){ $("body-gym").innerHTML = html; gymSig = html; }
}
let gs = {i:-1, r:[12,10,8], m:[]};
function gymDraw(){
  const n = $("gs-n").value, auto = musOf({n}), l = lastEx(n, todayIso());
  $("gs-mw").hidden = !n.trim() || !!auto.length; $("gs-m").innerHTML = MUS.map(([k,t]) => '<button type="button" class="chip sm' + (gs.m.includes(k) ? " on" : "") + '" data-gm="' + k + '">' + t + '</button>').join("");
  $("gs-last").textContent = l ? "Last time, " + fmt(l.date) + ": " + (l.kg ? l.kg + " kg · " : "") + repsOf(l).join(", ") : "";
}
function gymReps(){ $("gs-r").innerHTML = gs.r.map((v,i) => '<input type="number" inputmode="numeric" min="0" data-gr="' + i + '" value="' + esc(v) + '" aria-label="Reps in set ' + (i+1) + '">').join("") + (gs.r.length < 8 ? '<button type="button" data-grp="1" aria-label="One more set">+</button>' : "") + (gs.r.length > 1 ? '<button type="button" data-grp="-1" aria-label="One set less">−</button>' : ""); }
function gymOpen(i){
  const e = i >= 0 ? (gymDoc().ex || [])[i] : null; gs = {i:e ? i : -1, r:e ? repsOf(e).slice() : [12,10,8], m:e && e.m ? e.m.slice() : []};
  $("gs-h").textContent = e ? "Fix it" : "What did you do?"; $("gs-n").value = e ? e.n : ""; $("gs-kg").value = e && e.kg ? e.kg : ""; $("gs-del").hidden = !e; $("gs-toast").textContent = "";
  const seen = {}, mine = all("sets").sort((a,b) => String(b.date).localeCompare(String(a.date))).flatMap(s => (s.ex || []).map(x => x.n)), plan = ((get("meta","body") || {}).plan || []).flatMap(p => (p.exercises || []).flatMap(x => String(x.n).split(" + ")));
  $("gs-sug").hidden = !!e; $("gs-sug").innerHTML = mine.concat(plan).filter(n => { const k = String(n).toLowerCase(); if (seen[k] || (gymDoc().ex || []).some(x => String(x.n).toLowerCase() === k)) return false; return (seen[k] = 1); }).slice(0,14).map(n => '<button type="button" class="chip sm" data-gsug="' + esc(n) + '">' + esc(n[0].toUpperCase() + n.slice(1)) + '</button>').join("");
  gymReps(); gymDraw(); $("gymsheet").hidden = false;
}
function gymWrite(ex){
  const id = gymId(), d = todayIso(), had = all("wins").some(w => w.key === "gym" && w.date === d);
  if (!ex.length){ del("sets", id); if (get("wins", id)) xpTick(id, false, {}, null); return; }
  set("sets", id, {date:d, at:(get("sets", id) || {}).at || nowIso(), session:"own", ex});
  if (!had) xpTick(id, true, {key:"gym", label:"Gym", xp:20}, $("body-today")); wonCheck();
}
$("gs-n").addEventListener("input", gymDraw);
$("gs-r").addEventListener("input", e => { const i = e.target.closest("[data-gr]"); if (i) gs.r[Number(i.dataset.gr)] = i.value; });
$("gymsheet").addEventListener("click", e => {
  const T = s => e.target.closest(s); let b;
  if (e.target.id === "gymsheet" || T("#gs-close")){ $("gymsheet").hidden = true; return; }
  if ((b = T("[data-gsug]"))){ const n = b.dataset.gsug, l = lastEx(n, todayIso()); $("gs-n").value = n; if (l){ $("gs-kg").value = l.kg || ""; gs.r = repsOf(l).slice(); gs.m = l.m ? l.m.slice() : []; gymReps(); } gymDraw(); return; }
  if ((b = T("[data-gm]"))){ const k = b.dataset.gm; gs.m = gs.m.includes(k) ? gs.m.filter(x => x !== k) : gs.m.concat(k); gymDraw(); return; }
  if ((b = T("[data-gkg]"))){ $("gs-kg").value = Math.max(0, (parseFloat($("gs-kg").value) || 0) + Number(b.dataset.gkg)) || ""; return; }
  if ((b = T("[data-grp]"))){ if (b.dataset.grp === "1") gs.r.push(gs.r[gs.r.length-1]); else gs.r.pop(); gymReps(); return; }
  if (T("#gs-del")){ const old = (gymDoc().ex || []).slice(); gymWrite(old.filter((_,i) => i !== gs.i)); $("gymsheet").hidden = true; toast($("body-toast"), "Deleted.", () => gymWrite(old)); return; }
  if (T("#gs-save")){ const n = $("gs-n").value.trim(), kg = parseFloat($("gs-kg").value), r = gs.r.map(Number).filter(x => x > 0);
    if (!n){ $("gs-toast").textContent = "Give it a name first."; $("gs-n").focus(); return; } if (!r.length){ $("gs-toast").textContent = "Add the reps for at least one set."; return; }
    const x = {n:n[0].toUpperCase() + n.slice(1), kg:kg > 0 ? kg : null, r, reps:r[0]}; if (!musOf({n}).length && gs.m.length) x.m = gs.m;
    const ex = (gymDoc().ex || []).slice(); if (gs.i >= 0) ex[gs.i] = x; else ex.push(x); gymWrite(ex); $("gymsheet").hidden = true; }
});
document.addEventListener("click", e => { const a = e.target.closest("[data-gadd]"), x = e.target.closest("[data-gex]"); if (a) gymOpen(-1); else if (x) gymOpen(Number(x.dataset.gex)); });
function renderBody(){
  renderRun();
  const b = get("meta","body") || {}, days = weekDays(), isos = days.map(localIso);
  const gyms = all("wins").filter(w => w.key === "gym" || w.key === "padel" || w.key === "run"), wk = gyms.filter(g => isos.includes(g.date));
  $("body-updated").textContent = b.updated ? "Updated " + b.updated : "";
  $("body-week").innerHTML = days.map(d => { const di = localIso(d), fut = di > todayIso(); return '<div class="rday' + (di === todayIso() ? " today" : "") + (fut ? " fut" : "") + '">' + ringSvg(tes(di)) + '<span>' + d.toLocaleDateString("en-GB",{weekday:"narrow"}) + '</span></div>'; }).join("");
  bodyHero(b, gyms, wk); renderGym();
  // Fuel
  const F = [{k:"wcr",t:"Morning water + creatine 10 g"},{k:"breakfast",t:"Breakfast"},{k:"lunch",t:"Lunch"},{k:"dinner",t:"Dinner"},{k:"shake",t:"Protein yogurt"}];
  const td = get("fuel", todayIso()) || {};
  $("body-fuelN").textContent = F.filter(f => td[f.k]).length + " of " + F.length + " today";
  $("body-fuel").innerHTML = F.map(f => '<button class="chip sm' + (td[f.k] ? " on" : "") + '" data-fuel="' + esc(f.k) + '">' + (td[f.k] ? "✓ " : "") + esc(f.t) + '</button>').join("");
  // Weight
  const ws = all("weights").filter(w => w.kg).sort((a,c) => String(a.date).localeCompare(String(c.date)));
  $("body-kgNow").textContent = ws.length ? ws[ws.length-1].kg + " kg · " + fmt(ws[ws.length-1].date) : "";
  $("body-wchart").innerHTML = spark(ws.map(w => ({d:w.date, v:w.kg})), {label:"Weight over time", empty:"Two Saturdays in, your weight line appears here."});
  $("body-rules").innerHTML = (b.rules || []).map(r => '<div class="row" style="display:block"><b style="font-weight:500">' + esc(r.t) + '</b><div class="small">' + esc(r.w || "") + '</div></div>').join("");
}
document.addEventListener("click", e => {
  const f = e.target.closest("[data-fuel]"); if (f){ const d = todayIso(), cur = Object.assign({}, get("fuel", d) || {}); cur[f.dataset.fuel] = !cur[f.dataset.fuel]; cur.date = d; set("fuel", d, cur); xpTick("fuel-" + f.dataset.fuel + "-" + d, cur[f.dataset.fuel], {key:"fuel", label:"Fuel · " + f.textContent.replace(/^✓ /,""), xp:2}, f); }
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
let treOpen = false, treKeep = null;
function treProject(F, inv){
  const buys = all("buys"), set = F.set || "2026-12-20";
  const off = m => buys.filter(b => !b.plan && (b.date || "") >= set && (m === 0 ? b.date < "2027-01" : (b.date || "").slice(0,7) === "2027-" + String(m).padStart(2,"0"))).reduce((a,b) => a + (b.eur || 0), 0);
  let c = F.cashNow - F.oneoffs.filter(o => o.m === 0).reduce((a,o) => a + o.eur, 0) - off(0); const p = [c];
  for (let m = 1; m <= 12; m++){ c += inv * (1 - F.aside) - F.burn.target - (F.bets || 0); F.oneoffs.filter(o => o.m === m).forEach(o => c -= o.eur); c -= off(m); p.push(c); }
  return p;
}
const k1 = n => (n < 0 ? "−€" : "€") + Math.abs(Math.round(n / 1000)) + "k";
function renderTreasury(m){
  const F = m.forecast, el = $("mo-tre");
  el.hidden = !F; if (!F) return;
  const mo = (m.months || []).slice(-2), avg = mo.length ? mo.reduce((x,y) => x + y.v, 0) / mo.length : F.invoiced.likely, out = F.burn.target + (F.bets || 0);
  const nowKeep = Math.max(0, Math.round((avg * (1 - F.aside) - out) / 100) * 100), steps = [0,500,1000,1500].map(x => nowKeep + x), keep = treKeep == null || !steps.includes(treKeep) ? nowKeep : treKeep;
  const invOf = k => (k + out) / (1 - F.aside), L = treProject(F, invOf(keep)), N = treProject(F, invOf(nowKeep)), T = treProject(F, invOf(steps[3])), today = L[0], end = L[12];
  const future = F.oneoffs.filter(o => o.m > 0).reduce((x,o) => x + o.eur, 0), need = t => (t - today + future) / 12;
  const rungs = F.rungs || [], nxt = rungs.find(r => r.eur > end) || rungs[rungs.length - 1] || {eur: end * 1.5, t: "Next"};
  const w = 320, h = 64, mn = Math.min(...N, ...L), mx = Math.max(...T, ...L), X = i => i / 12 * w, Y = v => h - 4 - (v - mn) / ((mx - mn) || 1) * (h - 8);
  const d = p => p.map((v,i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1)).join("");
  const M = "JFMAMJJASOND";
  let html = '<button class="tre-hd" id="mo-treTap" aria-expanded="' + treOpen + '"><span class="k">💰 The Treasury · 2027</span><span class="op">' + (treOpen ? "Close" : "Open") + ' ›</span></button>' +
    '<div class="tre-big">' + k1(today) + ' <i>→</i> ' + k1(end) + '</div><div class="tre-s">today, and about where you land in December 2027 with every trip and the Sprite paid</div>' +
    '<svg class="tre-line" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none"><path d="' + d(L) + 'L' + w + ' ' + h + 'L0 ' + h + 'Z" fill="#ffe6a0" fill-opacity=".1"/>' + (keep !== nowKeep ? '<path d="' + d(N) + '" fill="none" stroke="#ffd46b" stroke-opacity=".45" stroke-width="1.5" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>' : "") + '<path d="' + d(L) + '" fill="none" stroke="#ffd46b" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>' +
    '<div class="tre-s" style="margin:12px 0 8px">If I keep this much a month</div><div class="tre-keep">' + steps.map((k,i) => '<button type="button" data-tkeep="' + k + '" class="' + (k === keep ? "on" : "") + '"><b>' + e50(k) + '</b><span>' + (i ? "+" + e50(k - nowKeep) : "now") + '</span></button>').join("") + '</div>' +
    '<div class="tre-qs">' + (F.quarters || []).map(q => '<span>' + esc(q.q) + '<b>' + esc(q.t.split(",")[0].split(" or ")[0]) + '</b></span>').join("") + '</div>';
  if (treOpen){
    html += '<div class="tre-more">' +
      '<div class="small">Keeping ' + e50(keep) + ' a month means invoicing about ' + e50(invOf(keep)) + '. That is after ' + Math.round(F.aside * 100) + '% for tax, ' + e50(F.burn.target) + ' to live and ' + e50(F.bets || 0) + ' on your skills. Trips and the watch come to ' + e50(future) + '. Your emergency fund is on top, never counted.</div>' +
      '<div class="lab" style="margin-top:16px"><span>The ladder · no ceiling</span></div>' +
      rungs.filter((r, i) => end >= r.eur || i <= rungs.indexOf(nxt) + 1).reverse().map(r => '<div class="row"><span class="t">' + e50(r.eur) + ' · ' + esc(r.t) + '<span>' + esc(r.line || "") + '</span></span><span class="small">' + (end >= r.eur ? "✓ on this path" : "keep " + e50(need(r.eur)) + "/mo") + '</span></div>').join("") +
      '<div class="lab" style="margin-top:16px"><span>A trip every quarter</span></div>' +
      (F.quarters || []).map(q => '<div class="row"><span class="t">' + esc(q.q) + ' · ' + esc(q.t) + '<span>' + esc(q.sub || "") + '</span></span><span>~' + e50(q.eur) + '</span></div>').join("") +
      '<div class="lab" style="margin-top:16px"><span>What goes out in 2027</span></div>' +
      F.oneoffs.filter(o => o.m > 0).map(o => '<div class="row"><span class="t">' + esc(o.t) + '</span><span' + (o.eur < 0 ? ' class="in"' : "") + '>' + M[o.m - 1] + ' · ' + (o.eur < 0 ? "+" + e50(-o.eur) : o.eur ? e50(o.eur) : "work") + '</span></div>').join("") +
      (F.us ? '<div class="small" style="margin-top:12px">🇺🇸 ' + esc(F.us.t) + ': ' + esc(F.us.note) + '</div>' : "") +
      '<div class="small" style="margin-top:8px">Spending guard: ' + e50(F.burn.target) + ' a month, amber past ' + e50(F.burn.amber) + ', red past ' + e50(F.burn.ceiling) + '. On spending, never on earning. Estimates.</div></div>';
  }
  el.innerHTML = html;
  $("mo-treTap").onclick = () => { treOpen = !treOpen; renderTreasury(m); };
  el.querySelectorAll("[data-tkeep]").forEach(b => b.onclick = () => { treKeep = Number(b.dataset.tkeep); renderTreasury(m); });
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
  renderTreasury(m); renderBuys(m); renderGoals();
  const skAll = (m.skillSpend || {}).items || [], skM = skAll.filter(x => String(x.d).slice(0,7) === todayIso().slice(0,7)), skV = skM.reduce((a,x) => a + (x.eur || 0), 0), skEst = skM.some(x => x.est);
  $("mo-tiles").innerHTML =
    '<div class="tile3"><div class="hd"><span>Saved</span></div><div><div class="n">' + esc(m.saved || "to fill") + '</div><div class="small">' + (m.emergencyFund ? "✓ emergency fund covered" : "emergency fund: to set") + '</div></div></div>' +
    '<div class="tile3"><div class="hd"><span>Spending</span></div><div><div class="n">' + eur(burn) + '</div><div class="small">a month, all in</div></div></div>' +
    '<button class="tile3" id="mo-subsJump"><div class="hd"><span>Subscriptions</span><span>›</span></div><div><div class="n">' + eur(subs) + '</div><div class="small">' + eur(subs*12) + ' a year</div></div></button>' +
    '<div class="tile3"><div class="hd"><span>On your skills</span></div><div><div class="n">' + (skM.length ? (skEst ? "~" : "") + eur(skV) : "…") + '</div><div class="small">' + (skM.length ? esc([...new Set(skM.map(x => x.t))].join(", ")) + ", this month" : "nothing logged yet this month") + '</div></div></div>';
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

/* ---------- Cookie jar (29 Nov 2026, his ask: open it, see every win) ---------- */
const CJ_TAG = {work:"Work", life:"Life", body:"Body", money:"Money", love:"Heart"};
function cjList(){ return ((get("meta","cookies") || {}).list) || []; }
function renderJar(){ if ($("cj-count")) $("cj-count").textContent = "tap to open"; }
let cjOrder = [], cjI = 0;
// The jar is proof for a down day: photos that only say where or when stay in the scrapbook (27 Dec 2026).
const jarList = () => scraps().filter(x => x.src !== "photos" && !(x.own && x.file && (x.t === "A good one" || x.t === "Photo")));
function cjShow(){ const L = jarList(); if (!L.length){ $("cj-card").innerHTML = '<b>The jar is empty. Add your first win.</b>'; return; }
  if (cjI >= cjOrder.length){ cjOrder = L.map((_,i) => i).sort(() => Math.random() - .5); cjI = 0; }
  const x = L[cjOrder[cjI++]] || L[0], c = $("cj-card");
  c.classList.toggle("gold", x.src === "hard"); c.innerHTML = '<span class="cjtag">🍪 ' + esc(x.src === "hard" ? "Hard thing" : CJ_TAG[x.a] || "Win") + " · " + esc(x.dl || fmt(x.date)) + '</span><b>' + esc(x.t) + '</b>' + (x.n ? '<span class="small">' + esc(x.n) + '</span>' : "");
  c.classList.remove("in"); void c.offsetWidth; c.classList.add("in"); }
function cjBurst(){ const b = $("cj-burst"); b.innerHTML = Array.from({length:9}, (_,i) => '<i style="--dx:' + Math.round((Math.random()-.5)*260) + 'px;--dy:' + Math.round(-90 - Math.random()*170) + 'px;--r:' + Math.round(Math.random()*540) + 'deg;animation-delay:' + (i*40) + 'ms">🍪</i>').join(""); }
function cjRenderAll(){ const L = jarList();
  $("cj-list").innerHTML = '<div class="lab"><span>Every win</span></div>' + L.map(x => '<div class="row' + (x.src === "hard" ? " hdrow" : "") + '"><span class="t">' + esc(x.t) + '<span>' + esc(x.dl || fmt(x.date)) + (x.n ? " · " + esc(x.n) : "") + '</span></span>' + winX(x) + '</div>').join("") + '<div class="toast" id="cj-toast" aria-live="polite"></div>' +
    '<form class="g" id="cj-form" autocomplete="off" style="margin-top:12px"><input class="field" id="cj-t" placeholder="A win worth keeping" aria-label="New cookie"><select class="field" id="cj-a" aria-label="Area" style="max-width:110px">' + Object.entries(CJ_TAG).map(([k,v]) => '<option value="' + k + '">' + v + '</option>').join("") + '</select><button class="btn solid" type="submit">Add · +5</button></form>'; }
$("cj-open").addEventListener("click", () => { const ov = $("cjov"); ov.hidden = false; $("hd-stage").hidden = true; $("cj-list").hidden = true; $("cj-stage").hidden = false; ov.classList.remove("open"); $("cj-card").classList.remove("in"); $("cj-card").innerHTML = ""; void ov.offsetWidth; ov.classList.add("open"); cjBurst(); cjOrder = []; cjI = 0; setTimeout(cjShow, 750); track("tap","cookiejar.open"); });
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

/* ---------- Think (27 Dec 2026, round two: "less sorting, actually get value from going onto that section") ----------
   One card at a time, prepared by Claude from his notes: what I see in his words, one question, then one step.
   thinkcards/<id> {order, topic, title, read, quotes:[{t,d}], q, step, takes:[{t,at}], back:{t,at}, stepDone, done, skip}
   meta/think.topics [{id, name, line, threads}]: the four things everything files under. He never files anything himself. */
let openTheme = null, justSaved = null;
const cards = () => all("thinkcards").filter(c => !c.done).sort((a,b) => (a.order||0) - (b.order||0));
function thinkSave(id, t){ if (id.startsWith("room:")) return roomSave(id.slice(5), t); const c = get("thinkcards", id); if (!c || !t) return; const at = nowIso(), n = (c.takes || []).length;
  update("thinkcards", id, {takes:(c.takes || []).concat([{t, at}])}); add("thoughts", {t, at, date:todayIso(), thread:c.thread || "", src:"think", card:id, filedBy:"claude", ok:true});
  xpTick("tc-" + id, true, {key:"answer", label:"Thought it through: " + String(c.title).slice(0,40), xp:10}, null); $("think-toast").textContent = n ? "Added." : "Kept. +10"; }
/* Four circles that touch, sized by how much he wrote. Biggest in the middle, each next one tucked against the others. */
function orbs(E, L){ const W = E.clientWidth || 320, mx = Math.max(1, ...L.map(x => x.n)), P = [];
  L.map((x,i) => Object.assign({i, r:W * (.135 + .125 * Math.sqrt(x.n / mx))}, x)).sort((a,b) => b.r - a.r).forEach(c => { if (!P.length){ c.x = W*.32; c.y = 0; P.push(c); return; } let best = null;
    P.forEach(p => { for (let a = 0; a < 360; a += 4){ const x = p.x + (p.r + c.r + 5)*Math.cos(a*Math.PI/180), y = p.y + (p.r + c.r + 5)*Math.sin(a*Math.PI/180); if (x - c.r < 0 || x + c.r > W || P.some(q => Math.hypot(q.x - x, q.y - y) < q.r + c.r + 4)) continue; const cx = P.reduce((s,q) => s + q.y, 0) / P.length, d = Math.abs(y - cx) * 1.6 + Math.abs(x - W/2) * .3; if (!best || d < best.d) best = {x, y, d}; } });
    c.x = best ? best.x : W/2; c.y = best ? best.y : Math.max(...P.map(q => q.y + q.r)) + c.r + 5; P.push(c); });
  const top = Math.min(...P.map(c => c.y - c.r)), H = Math.max(...P.map(c => c.y + c.r)) - top;
  const html = P.map((c,k) => '<button class="orb2 o' + k + '" type="button" data-topic="' + esc(c.t.id) + '" style="width:' + (2*c.r).toFixed(0) + 'px;height:' + (2*c.r).toFixed(0) + 'px;left:' + (c.x - c.r).toFixed(0) + 'px;top:' + (c.y - c.r - top).toFixed(0) + 'px"><b>' + esc(c.t.name) + '</b><span>' + c.n + (c.n === 1 ? " note" : " notes") + '</span></button>').join("");
  E.style.height = H.toFixed(0) + "px"; if (E._h !== html){ E._h = html; E.innerHTML = html; } }
const srcOf = s => { s = String(s || ""); return /whatsapp/i.test(s) ? "WhatsApp" : /flight/i.test(s) ? "your flight journal" : /trip note/i.test(s) ? "your US trip note" : /titans/i.test(s) ? "your Kindle" : /^(app|page|think|room|tonight)$/i.test(s) ? "this app" : "your phone"; };
function renderThink(){
  renderRoom();
  renderJar(); const meta = get("meta","think") || {}, C = cards(), thoughts = all("thoughts"); 
  $("think-n").textContent = "";
  deckSet("think-card", C.length ? C.map(c => '<section class="panel tcard">' + '<div class="serif tct">' + esc(c.title) + '</div>' + (c.read ? '<p class="tcr">' + esc(c.read) + '</p>' : "") +
      (c.quotes || []).map(q => '<blockquote class="tcq">' + esc(q.t) + '<span>you, ' + esc(q.d) + '</span></blockquote>').join("") +
      '<div class="tcask">' + esc(c.q) + '</div>' +
      (c.takes || []).map(x => '<div class="tcme"><p>' + esc(x.t) + '</p><span>' + esc(fmt(x.at)) + '</span></div>').join("") +
      (c.back ? '<div class="tcback"><span>Claude</span><p>' + esc(c.back.t) + '</p></div>' : "") +
      '<div class="wr"><textarea class="wrt" rows="1" data-wr="' + esc(c.id) + '" placeholder="' + ((c.takes || []).length ? "Add to it…" : "Write here…") + '" aria-label="' + esc(c.q) + '" autocapitalize="sentences"></textarea><button class="btn solid wrk" data-wrk="' + esc(c.id) + '" type="button" hidden>Keep</button></div>' +
      ((c.takes || []).length ? '<button class="tcstep" data-tcs="' + esc(c.id) + '" type="button"><span class="c"></span><span><small>One step, then it\'s settled</small>' + esc(c.step) + '</span></button>' : "") + '</section>') : ['<section class="panel tcard">' + '<div class="serif tct">Nothing open.</div><p class="tcr">You\'ve settled everything here. New ones come with your Friday check-in.</p>' + '</section>']);
  const T = meta.topics || [];
  orbs($("think-topics"), T.map(t => ({t, n:thoughts.filter(x => (t.threads || []).includes(x.thread)).length})));
  const D = all("thinkcards").filter(x => x.done).sort((a,b) => String(b.doneAt).localeCompare(String(a.doneAt)));
  $("think-doneWrap").hidden = !D.length; $("think-done").innerHTML = D.map(x => { const k = (x.takes || [])[(x.takes || []).length - 1]; return '<div class="row"><span class="t"><b style="font-weight:500">' + esc(x.title) + '</b><span>' + esc(x.keep || (k ? k.t : "")) + '</span></span><span class="small">' + esc(fmt(x.doneAt)) + '</span></div>'; }).join("");
  // Every note shows where it is (30 Nov 2026, his note: "I can't trust it to store")
  const mine = thoughts.filter(x => x.t).sort((a,b) => String(b.at).localeCompare(String(a.at))), waiting = new Set(queue.filter(q => q.col === "thoughts").map(q => q.id));
  { const by = {}; mine.forEach(x => { const s = srcOf(x.src); by[s] = (by[s] || 0) + 1; }); $("think-kept").innerHTML = 'Every note you\'ve written · ' + mine.length + '<small class="small nsrc">' + Object.entries(by).sort((a,b) => b[1] - a[1]).map(x => x[1] + " from " + esc(x[0])).join(", ") + '</small>'; }
  $("think-receipt").innerHTML = mine.slice(0,12).map(x => noteHtml(x, waiting.has(x.id))).join("");
  const ot = T.find(t => t.id === openTheme); $("tsheet").hidden = !ot;
  if (ot){ const th = (ot.threads || []).map(i => get("threads", i)).filter(Boolean), N = mine.filter(x => (ot.threads || []).includes(x.thread));
    $("tsheet-body").innerHTML = '<div class="serif" style="font-size:30px;line-height:1.1;margin-bottom:12px">' + esc(ot.name) + '</div>' + th.map(x => '<div class="tth"><b>' + esc(x.title) + '</b><p>' + esc(x.read || "") + '</p></div>').join("") + '<div class="lab" style="margin-top:18px"><span>In your words</span></div>' + N.map(x => noteHtml(x, false)).join(""); }
}
const noteHtml = (x, w) => '<div class="nt"><p>' + linkT(x.t) + '</p>' + fileHtml(x) + '<span class="small">' + esc(fmt(x.at)) + (w ? " · on this phone, sends when online" : "") + '</span></div>';
document.addEventListener("click", e => {
  const sb2 = e.target.closest("[data-sl]"); if (sb2){ const m = get("meta","money") || {}, log = Object.assign({}, m.saveLog || {}), k = sb2.dataset.sl, row = Object.assign({}, log[k] || {}); row[sb2.dataset.mo2] = !row[sb2.dataset.mo2]; log[k] = row; update("meta","money",{saveLog:log}); const sv = (m.save || []).find((x,i) => (x.k || String(i)) === k) || {}; xpTick("save-" + k + "-" + sb2.dataset.mo2, !!row[sb2.dataset.mo2], {key:"saved", label:"Kept a saving · " + String(sv.t || k).slice(0,30), xp:10}, sb2); return; }
  const pb = e.target.closest("[data-pot]"); if (pb){ const m = get("meta","money") || {}, pots = Object.assign({}, m.pots2 || {}); pots[pb.dataset.pot] = Math.max(0, (pots[pb.dataset.pot] || 0) + Number(pb.dataset.amt)); update("meta","money",{pots2:pots}); return; }
  const g = e.target.closest("[data-topic]"); if (g){ openTheme = g.dataset.topic; render(); return; }
  const tw = e.target.closest("[data-tcw]"); if (tw){ padOpen({card:tw.dataset.tcw, q:(get("thinkcards", tw.dataset.tcw) || {}).q}); return; }
  const ts = e.target.closest("[data-tcs]"); if (ts){ const id = ts.dataset.tcs, c = get("thinkcards", id); xpTick("tcs-" + id, true, {key:"step", label:"Settled: " + String(c.title).slice(0,40), xp:10}, ts); update("thinkcards", id, {done:true, doneAt:nowIso()}); toast($("think-toast"), "Settled. +10", () => { update("thinkcards", id, {done:false}); xpTick("tcs-" + id, false, {}, null); }); return; }
  if (e.target.id === "tsheet" || e.target.id === "tsheet-done"){ openTheme = null; render(); return; }

});

/* ---------- The Room (27 Dec 2026, his ask: the people he looks up to, weighing in on Think) ----------
   Nothing here talks to an AI. Claude prepares each one from his notes. room/<id> {date, q, line, voices:[{who, tag, tone, t, p, src, url, own}], land, ask, takes, thread, seen, done}
   mentors/<who> {one, principles:[{t, d, url}]}: how each person thinks, researched once. A voice names the one it leans on in `from`.
   meta/room.seats {<who>: {n, img, ini, box:[width, left, top]}, all % of the circle, so every head is the same size and centred}. The last seat at the table is always his. */
let rmD = null, rmI = -1, rmRaf = 0;
/* A deck is a row of cards you swipe. It keeps its place and takes the height of the card in front. */
const deckAt = {};
/* Writing happens in the card itself: the page grows with the words, Keep appears once there is something to keep. Drafts stay on this phone. */
function wrFill(t){ t.value = ls("lifeos-draft-" + t.dataset.wr) || ""; wrLook(t); }
function wrLook(t){ t.style.height = "auto"; if (t.offsetParent) t.style.height = t.scrollHeight + "px"; t.nextElementSibling.hidden = !t.value.trim(); }
document.addEventListener("input", e => { const t = e.target; if (!t.dataset || !t.dataset.wr) return; ls("lifeos-draft-" + t.dataset.wr, t.value); const k = t.nextElementSibling, was = k.hidden; wrLook(t); deckFit("think-card"); const lim = (window.visualViewport ? visualViewport.height + visualViewport.offsetTop : innerHeight) - ($("tabs") ? 96 : 20), y = k.getBoundingClientRect().bottom; if (y > lim) scrollBy({top:y - lim, behavior:was ? "smooth" : "auto"}); });
document.addEventListener("focusout", e => { if (e.target.dataset && e.target.dataset.wr) setTimeout(render, 250); });
document.addEventListener("click", e => { const b = e.target.closest("[data-wrk]"); if (!b) return; const t = b.previousElementSibling, v = t.value.trim(); if (!v) return; t.value = ""; ls("lifeos-draft-" + b.dataset.wrk, ""); t.blur(); thinkSave(b.dataset.wrk, v); });
function deckFit(id){ const E = $(id), n = E.children.length; if (!n || !E.clientWidth) return; const step = n > 1 ? E.children[1].offsetLeft - E.children[0].offsetLeft : 1, i = Math.max(0, Math.min(n - 1, Math.round(E.scrollLeft / step)));
  deckAt[id] = i; E.style.height = E.children[i].offsetHeight + "px"; [...$(id.replace("card","dots")).children].forEach((x,k) => x.classList.toggle("on", k === i)); }
function deckSet(id, H){ const E = $(id), html = H.join(""); if (E._h !== html && !(document.activeElement && document.activeElement.tagName === "TEXTAREA" && E.contains(document.activeElement))){ E._h = html; E.innerHTML = html; E.querySelectorAll("[data-wr]").forEach(wrFill); $(id.replace("card","dots")).innerHTML = H.length > 1 ? H.map(() => "<i></i>").join("") : "";
    const i = Math.min(deckAt[id] || 0, H.length - 1); if (i > 0 && E.children[i]) E.scrollLeft = E.children[i].offsetLeft - E.children[0].offsetLeft; } deckFit(id); }
["room-card","think-card"].forEach(id => { let q = 0; const f = () => { q = 0; deckFit(id); }; $(id).addEventListener("scroll", () => { if (!q) q = requestAnimationFrame(f); }, {passive:true}); $(id).addEventListener("scrollend", f); window.addEventListener("resize", f); });
if (document.fonts) document.fonts.ready.then(() => { deckFit("room-card"); deckFit("think-card"); });
const roomsNow = () => all("room").filter(x => !x.done && x.voices).sort((a,b) => String(b.date).localeCompare(String(a.date)) || (a.order||0) - (b.order||0));
const seatOf = k => (((get("meta","room") || {}).seats) || {})[k] || {n:k};
const faceHtml = k => { const s = k === "me" ? {ini:"You"} : seatOf(k); return '<i class="rf' + (k === "me" ? " me" : "") + '"><em>' + esc(s.ini || String(s.n).slice(0,1)) + '</em>' + (s.img ? '<img src="' + esc(s.img) + '" alt="" referrerpolicy="no-referrer" onerror="this.remove()" ' + (s.box ? 'style="width:' + s.box.map(Number).join("%;left:").replace(/;left:([^;]+)$/, ";top:$1") + '%"' : 'style="width:100%;height:100%;object-fit:cover"') + '>' : "") + '</i>'; };
function renderRoom(){ const L = roomsNow(); $("room-card").hidden = !L.length; deckSet("room-card", L.map(d => { const k = (d.takes || []).slice(-1)[0];
  return '<section class="panel rmcard"><div class="lab"><span>The Room</span>' + (d.seen ? "" : '<span class="rmnew">New</span>') + '</div><div class="rmstack">' + d.voices.map(v => faceHtml(v.who)).join("") + '</div><div class="serif tct">' + esc(d.q) + '</div>' +
    (k ? '<div class="tcme"><p>' + esc(k.t) + '</p><span>' + esc(fmt(k.at)) + '</span></div>' : '<p class="tcr">' + esc(d.line) + '</p>') + '<button class="btn ' + (k ? "" : "solid ") + 'rmgo" data-rmo="' + esc(d.id) + '" type="button">' + (k ? "Go back in" : "Step in") + '</button></section>'; })); }
function thinksHtml(v, s){ const m = get("mentors", v.who); if (!m || !(m.principles || []).length) return ""; const link = u => /^https:\/\//.test(u || "") ? ' <a href="' + esc(u) + '" target="_blank" rel="noopener">source</a>' : "";
  return '<details class="rmhow"><summary>How ' + esc(s.n) + ' thinks</summary>' + (m.one ? '<p class="rmone">' + esc(m.one) + '</p>' : "") + m.principles.map(p => '<div class="rmpr' + (p.t === v.from ? " on" : "") + '"><b>' + esc(p.t) + '</b><p>' + esc(p.d) + link(p.url) + '</p></div>').join("") + '</details>'; }
function roomSave(id, t){ const d = get("room", id); if (!d || !t) return; const at = nowIso(), n = (d.takes || []).length;
  update("room", id, {takes:(d.takes || []).concat([{t, at}])}); add("thoughts", {t, at, date:todayIso(), thread:d.thread || "", src:"room", card:id, filedBy:"claude", ok:true});
  xpTick("rm-" + id, true, {key:"answer", label:"The Room: " + String(d.q).slice(0,40), xp:10}, null); rmClose(); $("think-toast").textContent = n ? "Added." : "Kept. +10"; }
function rmPaint(){ rmRaf = 0; if (!rmD) return; const sl = $("rm-sl"), w = sl.clientWidth || 1, p = sl.scrollLeft / w, A = $("rm-arc"), W = A.clientWidth, R = Math.min(W, 460) * .66, N = rmD.voices.length;
  [...A.children].forEach((b,i) => { const d = i - p, a = Math.abs(d), g = d * .47, off = a > 2.6; b.style.transform = "translate(" + (W/2 - 44 + Math.sin(g) * R).toFixed(1) + "px," + ((1 - Math.cos(g)) * R * .82).toFixed(1) + "px) scale(" + Math.max(.6, 1 - a * .26).toFixed(3) + ")"; b.style.opacity = off ? 0 : Math.max(.45, 1 - a * .22); b.style.visibility = off ? "hidden" : ""; });
  const i = Math.max(0, Math.min(N, Math.round(p))); if (i !== rmI){ rmI = i; [...A.children].forEach((b,j) => { b.classList.toggle("on", j === i); b.setAttribute("aria-current", j === i); }); $("rm-n").textContent = i < N ? (i + 1) + " of " + N : "Your turn"; } }
function rmOpen(id){ const d = get("room", id) && Object.assign({id}, get("room", id)); if (!d || !d.voices) return; rmD = d; rmI = -1; $("rm-q").textContent = d.q;
  $("rm-arc").innerHTML = d.voices.map(v => v.who).concat(["me"]).map((k,i) => '<button type="button" class="rmseat" data-rmi="' + i + '">' + faceHtml(k) + '<span>' + esc(k === "me" ? "Your seat" : seatOf(k).n) + '</span></button>').join("");
  $("rm-sl").innerHTML = d.voices.map(v => { const s = seatOf(v.who); return '<section class="rms"><div class="rmw"><b>' + esc(s.n) + '</b><span class="rmt ' + esc(v.tone || "") + '">' + esc(v.tag) + '</span></div><p class="rmb">' + esc(v.t) + '</p><p class="rmp">' + esc(v.p) + '</p>' + (v.from ? '<p class="rmsrc">' + esc(v.from) + '</p>' : "") + thinksHtml(v, s) + '</section>'; }).join("") +
    '<section class="rms"><div class="rmw"><b>Where it lands</b></div><p class="rmp land">' + esc(d.land) + '</p><p class="rmb">' + esc(d.ask) + '</p><p class="rmsrc">How each one would likely answer, going by how they\'ve lived.</p><button class="padopen" id="rm-write" type="button"><span>' + ((d.takes || []).length ? "Add to it" : "Write") + '</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg></button></section>';
  $("rm").hidden = false; document.body.classList.add("padon"); $("rm-sl").scrollLeft = 0; rmPaint(); if (!d.seen) update("room", d.id, {seen:true}); track("tap","room.open"); }
function rmClose(){ if (!rmD) return; rmD = null; $("rm").hidden = true; document.body.classList.remove("padon"); }
$("rm-x").addEventListener("click", rmClose);
$("rm-sl").addEventListener("scroll", () => { if (!rmRaf) rmRaf = requestAnimationFrame(rmPaint); }, {passive:true});
$("rm-sl").addEventListener("scrollend", rmPaint);
$("rm-sl").addEventListener("keydown", e => { const k = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (k){ e.preventDefault(); rmGo(rmI + k); } });
const rmGo = i => $("rm-sl").scrollTo({left:i * $("rm-sl").clientWidth, behavior:matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth"});
window.addEventListener("resize", () => { if (rmD){ $("rm-sl").scrollLeft = Math.max(0, rmI) * $("rm-sl").clientWidth; rmPaint(); } });
window.addEventListener("hashchange", rmClose);
document.addEventListener("keydown", e => { if (e.key === "Escape" && $("pad").hidden) rmClose(); });
document.addEventListener("click", e => { const ro = e.target.closest("[data-rmo]"); if (ro) return rmOpen(ro.dataset.rmo); const s = e.target.closest("[data-rmi]"); if (s) return rmGo(Number(s.dataset.rmi)); if (e.target.closest("#rm-write") && rmD) padOpen({card:"room:" + rmD.id, q:rmD.ask}); });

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
  all("birthdays").filter(a => a.edited).forEach(a => { const k = String(a.was || a.name).toLowerCase(), g = m.get(k); m.delete(k); if (!hid.has(a.name.toLowerCase())) m.set(a.name.toLowerCase(), {name:a.name, m:a.m, d:a.d, fresh:!a.synced, gentle:g && g.gentle}); });
  all("birthdays").filter(a => !a.edited).forEach(a => { if (!m.has(a.name.toLowerCase()) && !hid.has(a.name.toLowerCase())) m.set(a.name.toLowerCase(), {name:a.name, m:a.m, d:a.d, fresh:!a.synced}); });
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
    return '<div class="row" data-bedit="' + esc(p.name) + '" role="button" tabindex="0"><span class="t">' + esc(p.name) + '<span>birthday' + (ideas.length ? " · idea: " + esc(ideas[0].t) : p.days <= 14 ? " · a message or a gift?" : "") + '</span></span><span class="' + (p.days <= 7 ? "warn" : "small") + '">' + esc(p.days < 7 ? inShort(p.days) + " " + p.next.getDate() : p.next.getDate() + " " + MONTHS[p.next.getMonth()].slice(0,3)) + '</span></div>'; }).join("") || '<div class="empty">Birthdays show here after the first sync.</div>';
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
    return head + '<div class="bday' + (p.days <= 14 && !p.gentle ? " soon" : "") + '" data-bedit="' + esc(p.name) + '" role="button" tabindex="0"><span class="d">' + p.d + '</span><span>' + esc(p.name) + '</span><span class="in">' + esc(inText(p.days)) + '<span class="edt">Edit</span></span></div>'; }).join("");
}
$("bday-day").innerHTML = '<option value="">Day</option>' + [...Array(31)].map((_,i) => "<option>" + (i+1) + "</option>").join("");
$("bday-month").innerHTML = '<option value="">Month</option>' + MONTHS.map((m,i) => '<option value="' + (i+1) + '">' + m.slice(0,3) + "</option>").join("");
$("bd-day").innerHTML = $("bday-day").innerHTML; $("bd-month").innerHTML = MONTHS.map((m,i) => '<option value="' + (i+1) + '">' + m + "</option>").join("");
let bdName = "";
document.addEventListener("click", e => {
  const be = e.target.closest("[data-bedit]"); if (be){ const p = people().find(x => x.name === be.dataset.bedit); if (!p) return; bdName = p.name; $("bd-name").value = p.name; $("bd-day").value = p.d; $("bd-month").value = p.m; $("bd-toast").textContent = ""; $("bdsheet").hidden = false; return; }
  if (e.target.id === "bdsheet" || e.target.id === "bd-close"){ $("bdsheet").hidden = true; return; }
  if (e.target.id === "bd-del"){ const n = bdName, P = get("meta","people") || {}, hidden = (P.hidden || []).concat([n]); update("meta","people",{hidden}); $("bdsheet").hidden = true; toast($("pe-callToast"), "Removed " + esc(n) + ".", () => update("meta","people",{hidden:hidden.filter(x => x !== n)})); return; }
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
$("bd-form").addEventListener("submit", e => { e.preventDefault(); const name = $("bd-name").value.trim(), d = Number($("bd-day").value), m = Number($("bd-month").value), old = bdName;
  if (!name || !d || !m){ $("bd-toast").textContent = "Add a name, a day and a month."; return; }
  if (new Date(2024, m-1, d).getMonth() !== m-1){ $("bd-toast").textContent = MONTHS[m-1] + " doesn't have a " + d + "."; return; }
  const b = all("birthdays").find(x => x.name === old), patch = {name, m, d, edited:true, synced:false, was:(b && b.was) || old, at:nowIso()};
  if (b) update("birthdays", b.id, patch); else add("birthdays", Object.assign({note:""}, patch));
  if (name !== old) all("giftIdeas").filter(g => g.who === old).forEach(g => update("giftIdeas", g.id, {who:name}));
  $("bdsheet").hidden = true; toast($("pe-callToast"), esc(name) + " is " + d + " " + MONTHS[m-1] + " now."); });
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
  $("wi-list").innerHTML = pickList.length ? '<section class="panel">' + pickList.map(w => '<div class="goal wrow">' + (w.img ? '<a href="' + esc(w.url || "#") + '" target="_blank" rel="noopener"><img src="' + esc(w.img) + '" alt="" loading="lazy"></a>' : '<span class="gph"></span>') + '<span class="t"><b>' + esc(w.name) + '</b><span>' + esc(w.brand || "") + '</span>' + (w.why ? '<span>' + esc(w.why) + '</span>' : "") + '<span class="chips" style="margin-top:6px">' + ["want","bought","pass"].map(st => '<button class="chip sm' + (w.state === st ? " on" : "") + '" data-ws="' + esc(w.id) + '" data-st="' + st + '">' + ({want:"Want",bought:"Bought",pass:"Pass"})[st] + '</button>').join("") + '</span></span>' + (w.cat === "Drops" ? '<button class="x" data-wdel="' + esc(w.id) + '" aria-label="Delete">×</button>' : '<span></span>') + '</div>').join("") + '</section>' : '<div class="empty" style="padding:0 6px">Nothing here yet.</div>';
}
function renderGoals(){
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
let tdMoved = 0, tdDrag = null, tdBusy = false, tdMore = false;
const tdDay = () => { const x = ls("lifeos-td"); return x && x.d === todayIso() ? x : {d:todayIso(), n:0}; }, tdAdd = k => { const x = tdDay(); ls("lifeos-td", {d:x.d, n:Math.max(0, x.n + k)}); };
function tdDraw(D, live){ if (tdDrag || tdBusy) return; const E = $("td-deck"); if (E.contains(document.activeElement) && document.activeElement.tagName === "INPUT") return;
  const since = s => { const n = daysTo(adminDue(s)); return n === 0 ? "for today" : n === -1 ? "since yesterday" : "since " + fmt(adminDue(s)); };
  const seen = tdDay().n, left = tdMore ? D.length : Math.min(D.length, 3 - seen);
  if (D.length && left <= 0){ E.innerHTML = '<section class="panel tdz"><b class="serif">That\'s your three.</b><span class="small">Enough for today.</span><button type="button" class="btn" data-td="more">I\'ve got energy, ' + D.length + ' more</button></section>'; return; }
  if (!D.length){ E.innerHTML = '<section class="panel tdz"><b class="serif">' + (seen ? "That's today done." : "Nothing for today.") + '</b><span class="small">The rest can wait.</span></section>'; return; }
  E.innerHTML = '<div class="tdst">' + D.slice(0,Math.min(3,left)).map((s,i) => '<section class="tdc c' + i + '"' + (i ? ' aria-hidden="true"' : ' data-id="' + esc(s.id) + '"') + '><i class="tdy">Done</i><i class="tdt">Tomorrow</i><div class="tdh"><span>' + esc(AGROUPS.includes(s.g) && s.g !== "Other" ? s.g : "To do") + '</span><span>' + since(s) + '</span></div><h2' + (i ? "" : ' data-aedit="' + esc(s.id) + '"') + '>' + linkT(s.t) + '</h2>' + (s.why ? '<p>' + esc(s.why) + '</p>' : s.every ? '<p>' + esc(everyTxt(s.every)[0].toUpperCase() + everyTxt(s.every).slice(1)) + '</p>' : "") + (i ? "" : fileHtml(s)) + '</section>').reverse().join("") + '</div>' +
    '<div class="tdb"><button type="button" class="btn" data-td="1">Tomorrow</button><button type="button" class="btn solid" data-td="done">Done</button></div><div class="tdb2"><button type="button" data-td="sun">Sunday</button><button type="button" data-td="7">Next week</button><button type="button" data-td="drop">Drop it</button><span>' + (left > 1 ? left + (tdMore ? " left" : " for today") : "last one") + '</span></div>'; }
function tickAdmin(id){ const s = get("admin", id), d = todayIso(), wid = s.every ? "admin-" + id + "-" + d : "admin-" + id;
  if (s.every){ const nd = addDays(d, s.every); update("admin", id, {due:nd, date:fmt(nd), lastDone:d}); } else update("admin", id, {prev:s.state, state:"done", tickedByYou:true, doneAt:d});
  set("wins", wid, {key:"admin", label:(s.every ? "Chore · " : "Admin · ") + s.t, xp:10, date:d, at:nowIso(), synced:false}); return () => del("wins", wid); }
function tdAct(k, dir){ const c = document.querySelector("#td-deck .c0"); if (!c || tdBusy) return; const id = c.dataset.id, keep = Object.assign({}, get("admin", id)); delete keep.id; tdBusy = true;
  c.classList.add("fly"); c.style.transform = k === "drop" ? "translateY(60px) scale(.8)" : "translateX(" + (dir || (k === "done" ? 1 : -1)) * 130 + "%) rotate(" + (dir || (k === "done" ? 1 : -1)) * 14 + "deg)"; c.style.opacity = 0; c.parentNode.classList.add("up");
  setTimeout(() => { tdBusy = false; let un = () => {}, msg;
    if (k === "done"){ un = tickAdmin(id); msg = "Done. +10"; }
    else if (k === "drop"){ del("admin", id); msg = "Dropped."; }
    else { const t = todayIso(), wd = new Date(t + "T12:00:00").getDay(), nd = addDays(t, k === "sun" ? (7 - wd) || 7 : Number(k)); update("admin", id, {due:nd, date:fmt(nd)}); msg = k === "1" ? "Tomorrow, then." : "Moved to " + fmt(nd) + "."; }
    tdAdd(1); render(); toast($("td-toast"), msg, () => { un(); tdAdd(-1); set("admin", id, keep); }); }, matchMedia("(prefers-reduced-motion:reduce)").matches ? 0 : 260); }
{ const E = $("td-deck"), mv = x => { const c = tdDrag.c; c.style.transform = "translateX(" + x + "px) rotate(" + (x/22).toFixed(1) + "deg)"; c.style.setProperty("--y", Math.max(0, Math.min(1, x/90))); c.style.setProperty("--n", Math.max(0, Math.min(1, -x/90))); };
  E.addEventListener("pointerdown", e => { const c = e.target.closest(".c0"); if (!c || tdBusy || e.target.closest("a,input,audio")) return; tdDrag = {c, x:e.clientX, y:e.clientY, on:false, dx:0, id:e.pointerId}; });
  E.addEventListener("pointermove", e => { if (!tdDrag || e.pointerId !== tdDrag.id) return; const dx = e.clientX - tdDrag.x, dy = e.clientY - tdDrag.y; if (!tdDrag.on){ if (Math.abs(dx) < 8 || Math.abs(dy) > Math.abs(dx)) return; tdDrag.on = true; tdDrag.c.setPointerCapture(e.pointerId); tdDrag.c.classList.add("drag"); } tdDrag.dx = dx; mv(dx); });
  const end = e => { if (!tdDrag) return; const {c, on, dx} = tdDrag; tdDrag = null; c.classList.remove("drag"); if (!on) return; tdMoved = Date.now(); if (e.type === "pointerup" && Math.abs(dx) > 90) tdAct(dx > 0 ? "done" : "1"); else { c.style.transform = ""; c.style.setProperty("--y", 0); c.style.setProperty("--n", 0); } };
  E.addEventListener("pointerup", end); E.addEventListener("pointercancel", end);
  E.addEventListener("click", e => { if (Date.now() - tdMoved < 350){ e.stopPropagation(); e.preventDefault(); return; } const b = e.target.closest("[data-td]"); if (b && b.dataset.td === "more"){ tdMore = true; render(); } else if (b) tdAct(b.dataset.td); }, true); }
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
  // The deck: what is due today or already late, one card at a time. Right = done, left = tomorrow. Everything this week sits under it.
  const due = live.filter(s => s.state !== "park" && adminDue(s) && daysTo(adminDue(s)) < 7), deck = due.filter(s => s.state !== "wait" && daysTo(adminDue(s)) <= 0).sort((a,b) => todoRank(a) - todoRank(b)), dIds = new Set(deck.map(s => s.id));
  const soon = due.filter(s => !dIds.has(s.id)).sort((a,b) => adminDue(a).localeCompare(adminDue(b))), uIds = new Set(due.map(s => s.id));
  tdDraw(deck, live);
  $("td-soonWrap").hidden = !soon.length;
  $("admin-next").innerHTML = soon.map(s => { const d = new Date(adminDue(s) + "T12:00:00"); return '<div class="tdr"><span class="tdd"><small>' + d.toLocaleDateString("en-GB",{weekday:"short"}) + '</small><b>' + d.getDate() + '</b></span><span class="t"><b data-aedit="' + esc(s.id) + '">' + linkT(s.t) + '</b>' + (s.state === "wait" ? '<span>waiting on someone</span>' : s.every ? '<span>' + everyTxt(s.every) + '</span>' : "") + '</span><button class="tick" data-tick="' + esc(s.id) + '" aria-label="Mark done: ' + esc(s.t) + '"></button></div>'; }).join("");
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
  const sum = otSum(), goal = otGoal(), pct = Math.min(100, Math.round(sum/(goal*60)*100)), st = otCfg().start;
  $("home-offtime").innerHTML = '<div class="othead"><b class="otn">' + (sum ? otTxt(sum) : "0h") + '</b><button class="link" id="ot-goal" type="button">of ' + goal + 'h this week</button></div><div class="bar otbar"><i style="width:' + pct + '%"></i></div>' +
    (st ? '<button class="btn solid big" id="ot-stop">I\'m back · since ' + new Date(st).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"}) + '</button><button class="link otcancel" id="ot-cancel">Cancel this one</button>'
        : '<button class="btn solid big" id="ot-start">Go offline now</button><div class="otadd"><span class="small">Already did some?</span><button class="chip sm" data-ot="30">30 min</button><button class="chip sm" data-ot="60">1h</button><button class="chip sm" data-ot="120">2h</button></div>');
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
let todoMore = false;
function todoRank(s){ if (s.top) return Number(s.top); const d = adminDue(s), k = d ? daysTo(d) : null, big = /tax|security/i.test(s.g || "") ? 0 : /money/i.test(s.g || "") ? 6 : 12;
  if (s.src === "drop") return 10; return 20 + big + (k == null ? 40 : k < 0 ? Math.min(20, -k) : k < 7 ? k : 30 + Math.min(60, k)); }
function renderFront(){
  nudgeDraw();
  $("home-kinds").innerHTML = DK.map(([k,n]) => '<button type="button" class="dk" data-dkopen="' + k + '">' + n + '</button>').join("");
  $("drop-kinds").innerHTML = DK.map(([k,n]) => '<button type="button" class="dk' + (k === dropKind ? " on" : "") + '" data-dk="' + k + '" aria-pressed="' + (k === dropKind) + '">' + n + '</button>').join("");
  // His own "who I want to be" lines from Tonight, a different one each time he opens the app.
  const seen = new Set(), lines = all("tonight").flatMap(t => (t.be || []).filter(x => x && x.trim().length > 7).map(x => ({x:x.trim(), d:t.id}))).filter(o => { const k = o.x.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  const ln = lines.length ? lines[lineI % lines.length] : null; $("home-line").hidden = !ln; if (ln) $("home-line").innerHTML = esc(ln.x) + '<span class="small">You wrote this on ' + esc(fmt(ln.d)) + '</span>';
  const z = abz(), did = z.done === todayIso();
  $("home-abz").innerHTML = z.b || z.z ? '<span class="abzb' + (did ? " done" : "") + '"><span><small>Today\'s one step</small>' + esc(z.b || "Set the next step") + '</span><span class="c" data-bdone="1" role="checkbox" aria-checked="' + did + '" aria-label="Step done">' + (did ? "✓" : "") + '</span></span>' + (z.z ? '<span class="abzz">For: ' + esc(z.z[0].toLowerCase() + z.z.slice(1)) + '</span>' : "") : '<span class="abzz" style="margin:0">Tap to set your one step for today</span>';
  renderHard(); renderYn();
  // The three that matter. Claude picks them (admin.top 1..3 with a short why); anything ticked is replaced by the next best. The rest opens under "See more".
  const live = all("admin").filter(s => s.state !== "done" && s.state !== "park" && s.state !== "wait"), L = live.map(s => ({s, r:todoRank(s)})).sort((a,b) => a.r - b.r).map(x => x.s), n = L.length;
  const row = (s, i) => { const d = adminDue(s), k = d ? daysTo(d) : null, when = k == null ? "" : k < -1 ? "since " + fmt(d) : k === -1 ? "since yesterday" : k === 0 ? "today" : k === 1 ? "tomorrow" : k < 7 ? "in " + k + " days" : fmt(d);
    return '<div class="td' + (i < 3 ? " big" : "") + '"><button class="tick" data-tick="' + esc(s.id) + '" aria-label="Mark done: ' + esc(s.t) + '"></button><span class="t"><b>' + linkT(s.t) + '</b>' + fileHtml(s) + ((i < 3 && s.why) || when ? '<span>' + esc(i < 3 && s.why ? s.why : when) + '</span>' : "") + '</span></div>'; };
  $("home-today").innerHTML = '<div class="lab"><span>' + (n > 3 ? "Top 3" : "To do") + '</span></div>' + (n ? L.slice(0,3).map(row).join("") : '<div class="small">All clear.</div>') +
    (n > 3 ? '<div class="tdmore"' + (todoMore ? "" : " hidden") + '>' + L.slice(3,9).map((s,i) => row(s, i+3)).join("") + (n > 9 ? '<a class="tdall" href="#admin">All ' + n + ' ›</a>' : "") + '</div><button class="seemore" id="todo-more" type="button">' + (todoMore ? "See less" : "See more · " + (n - 3)) + '</button>' : "");
  // Four tiles
  const td = tonightDoc(), br = ((get("daily", todayIso()) || {}).breath || 0) >= 1, sc = scraps(), pie = pies(), lp = pie[0], low = lp ? pieLow(lp) : null, off = otSum(), run = otCfg().start;
  const four = [
    '<a class="tnbar priv' + (td.done ? " ok" : "") + '" href="#tonight"><span><b>Tonight</b><span class="small">' + (td.done ? "saved" : NW[tnSize()] + (tnSize() === 1 ? " win, " : " wins, ") + NW[tnSize()] + " thanks, " + NW[tnSize()] + (tnSize() === 1 ? " line" : " lines")) + '</span></span><i>' + (td.done ? "✓" : "🌙") + '</i></a>',
    '<button class="offrow brrow' + (br ? " ok" : "") + '" id="home-breathe2"><span>🌬️ Breathe</span><b>' + (br ? "done today ✓" : mmss(brNow()) + " ›") + '</b></button>',
    '<a class="tile3 wintile" href="#wins"><span class="jarart">' + JAR + '</span><div class="n">Wins</div></a>',
    '<a class="tile3 priv pietile" href="#pie"><div class="hd"><span>Pie of life</span><span>›</span></div>' + (lp ? '<div class="pt">' + pieMini(lp.s) + '<span><b>' + pieAvg(lp) + '</b><small>out of 10</small></span></div>' : '<div class="n">Score it</div>') + '<div class="small">' + (low ? "average of 8 slices" : "one minute") + '</div></a>'];
  const sun = dayNow().getDay() === 0 && !(lp && lp.id === todayIso()); $("home-pie").hidden = !sun;
  if (sun) $("home-pie").innerHTML = pieMini(lp ? lp.s : Object.fromEntries(PIE.map(([k]) => [k,5]))) + '<span><b>Sunday. How full is your life?</b><span class="small">Eight slices, one minute' + (lp ? ". Last time " + pieAvg(lp) + " out of 10" : "") + '</span></span>';
  $("home-day").innerHTML = four.slice(0,2).join(""); $("home-four").innerHTML = four.slice(2).join("");
}
document.addEventListener("click", e => {
  const k = e.target.closest("[data-dk]"); if (k){ dropKind = k.dataset.dk; renderFront(); padLook(); $("drop-t").focus(); return; }
  const ko = e.target.closest("[data-dkopen]"); if (ko){ padOpen({kind:ko.dataset.dkopen}); return; }
  if (e.target.closest("#drop-open")){ padOpen({}); return; }
  if (e.target.closest("#pad-x")){ padClose(); return; }
  if (e.target.closest("#todo-more")){ todoMore = !todoMore; renderFront(); return; }
  if (e.target.closest("#ot-close") || e.target.id === "osheet"){ $("osheet").hidden = true; return; }
  if (e.target.closest("[data-bdone]")){ const on = abz().done !== todayIso(); update("meta","abz",{done:on ? todayIso() : ""}); xpTick("abz-" + todayIso(), on, {key:"abz", label:"Today's step · " + String(abz().b || "").slice(0,40), xp:10}, e.target); return; }
  if (e.target.closest("#home-abz")){ const z = abz(); ["z","b"].forEach(x => { $("z-" + x).value = z[x] || ""; }); $("zsheet").hidden = false; return; }
  if (e.target.closest("#home-breathe2")){ brOpen(); return; }
  if (e.target.closest("#home-pie")){ location.hash = "#pie"; return; }
  if (e.target.closest("#home-offgo")){ renderOfftime(); $("home-otToast").textContent = ""; $("osheet").hidden = false; return; }
  if (e.target.closest("#drop-x")){ dropClear(); return; }
});
$("zsheet-close").addEventListener("click", () => { $("zsheet").hidden = true; });
$("zsheet").addEventListener("click", e => { if (e.target.id === "zsheet") $("zsheet").hidden = true; });
$("zsheet-save").addEventListener("click", () => { const old = abz(), b = $("z-b").value.trim(); update("meta","abz",{z:$("z-z").value.trim(), b, done:b === old.b ? (old.done || "") : "", at:nowIso(), past:b !== old.b && old.b ? [{b:old.b, at:old.at || ""}].concat(old.past || []).slice(0,60) : (old.past || [])}); $("zsheet").hidden = true; });
/* The pad. padS.card = a Think card being answered; otherwise the four kinds. What he typed is kept on this phone until he saves it. */
let padS = {};
const padKey = () => "lifeos-draft" + (padS.card ? "-" + padS.card : "");
function padLook(){ $("drop-kinds").hidden = !!padS.card; $("pad-bar").hidden = !!padS.card; $("pad-q").hidden = !padS.q; $("pad-q").textContent = padS.q || ""; $("pad-h").textContent = "";
  $("drop-t").placeholder = padS.card ? "Start anywhere" : {todo:"What needs doing? One per line", note:"What's on your mind?", win:"What went well?", buy:"What to buy? One per line"}[dropKind]; }
function padFit(){ const v = window.visualViewport, p = $("pad"); if (!v || p.hidden) return; p.style.height = v.height + "px"; p.style.top = v.offsetTop + "px"; }
if (window.visualViewport){ visualViewport.addEventListener("resize", padFit); visualViewport.addEventListener("scroll", padFit); }
function padOpen(o){ padS = o; if (o.kind) dropKind = o.kind; if (!o.card) renderFront(); padLook(); $("pad").hidden = false; document.body.classList.add("padon"); $("pad-toast").textContent = ""; const t = $("drop-t"); t.value = ls(padKey()) || ""; padFit(); t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
function padClose(){ if (rec) rec.stop(); $("drop-t").blur(); $("pad").hidden = true; document.body.classList.toggle("padon", !!rmD); if (padS && padS.book) dropClear(); }
$("drop-t").addEventListener("input", () => ls(padKey(), $("drop-t").value));
function dropClear(){ if (dropUrl) URL.revokeObjectURL(dropUrl); dropBlob = null; dropFt = ""; dropUrl = ""; $("drop-img").value = ""; $("drop-prev").hidden = true; $("drop-prev").innerHTML = ""; }
function dropShow(){ dropUrl = URL.createObjectURL(dropBlob); $("drop-prev").hidden = false; $("drop-prev").innerHTML = (dropFt === "aud" ? '<audio controls src="' + dropUrl + '"></audio>' : '<img alt="" src="' + dropUrl + '">') + '<button type="button" class="x" id="drop-x" aria-label="Remove">×</button>'; }
// Big enough to print a full page one day (27 Dec 2026).
async function shrink(f, max = 2400){ const url = URL.createObjectURL(f); try{ const im = await new Promise((ok,no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; }); const s = Math.min(1, max/Math.max(im.width, im.height)), cv = document.createElement("canvas"); cv.width = Math.round(im.width*s); cv.height = Math.round(im.height*s); cv.getContext("2d").drawImage(im,0,0,cv.width,cv.height); return await new Promise((ok,no) => cv.toBlob(b => b ? ok(b) : no(new Error("photo")), "image/jpeg", .86)); } finally { URL.revokeObjectURL(url); } }
$("drop-img").addEventListener("change", async e => { const f = e.target.files[0]; if (!f) return; try{ const b = await shrink(f); dropClear(); dropBlob = b; dropFt = "img"; dropShow(); }catch(err){ $("pad-toast").textContent = "Couldn't read that photo."; } });
$("drop-mic").addEventListener("click", async () => { if (rec){ rec.stop(); return; }
  try{ const st = await navigator.mediaDevices.getUserMedia({audio:true}), parts = []; rec = new MediaRecorder(st); rec.ondataavailable = ev => parts.push(ev.data);
    rec.onstop = () => { st.getTracks().forEach(t => t.stop()); const type = rec.mimeType || "audio/mp4"; rec = null; $("drop-mic").classList.remove("live"); $("pad-toast").textContent = ""; dropClear(); dropBlob = new Blob(parts, {type}); dropFt = "aud"; dropShow(); };
    rec.start(); $("drop-mic").classList.add("live"); $("pad-toast").textContent = "Recording. Tap the mic to stop.";
  }catch(err){ rec = null; $("pad-toast").textContent = "The mic is off for this app. The keyboard mic works too."; } });
async function dropUpload(){ if (!dropBlob) return ""; if (!sb) return await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(dropBlob); });
  const ext = dropFt === "img" ? "jpg" : /webm/.test(dropBlob.type) ? "webm" : "m4a", p = todayIso() + "/" + rid() + "." + ext, r = await sb.storage.from("drops").upload(p, dropBlob, {contentType:dropBlob.type || "application/octet-stream"}); if (r.error) throw r.error; return p; }
$("drop-form").addEventListener("submit", async e => { e.preventDefault(); if (dropBusy) return; if (rec){ rec.stop(); return; } let t = $("drop-t").value.trim(); if (!t && !dropBlob) return;
  if (padS.card){ thinkSave(padS.card, t); ls(padKey(), ""); $("drop-t").value = ""; padClose(); return; }
  const book = !!padS.book, kind = dropKind, ft = dropFt, P = $("pad-toast"), T = route === "wins" ? $("sc-toast") : route === "think" ? $("think-toast") : $("drop-toast"); let file = ""; dropBusy = true;
  try{ if (dropBlob){ P.textContent = "Saving…"; file = await dropUpload(); } }catch(err){ dropBusy = false; P.textContent = "No signal for the file. It's still here, tap Save again."; return; }
  dropBusy = false; const x = file ? {file, ft} : {}, name = t || (ft === "aud" ? "Voice note" : "Photo"); $("drop-t").value = ""; ls(padKey(), ""); dropClear(); padClose();
  if (kind === "todo"){ const ids = (file ? [name] : name.split("\n").map(s => s.replace(/^[-•*]\s*/, "").trim()).filter(Boolean)).map(s => add("admin", Object.assign({t:s, w:"Dropped on Home", state:"you", order:-Date.now()/1e9, date:"", due:"", g:"Other", src:"drop", at:nowIso()}, x))); toast(T, ids.length > 1 ? ids.length + " on your list." : "On your list.", () => ids.forEach(i => del("admin", i))); }
  else if (kind === "note"){ const id = add("thoughts", Object.assign({t:name, at:nowIso(), date:todayIso(), thread:"", src:"app"}, x)); toast(T, "Kept in Think.", () => del("thoughts", id)); }
  else if (kind === "win"){ const id = add("scraps", Object.assign({t:book && !t ? "A good one" : name, date:todayIso(), at:nowIso()}, book ? {show:true} : {}, x)); if (book) flNew = id; xpTick("scrap-" + id, true, {key:"scrap", label:"Win · " + name.slice(0,40), xp:5}, $("drop-form")); toast(T, "In your scrapbook. +5", () => { del("scraps", id); xpTick("scrap-" + id, false, {}, null); }); }
  else { const ids = (file ? [name] : name.split(/[,\n]/).map(s => s.trim()).filter(Boolean)).filter(s => !shopHas(s)).map(s => add("shop", Object.assign({t:s, done:false, at:nowIso()}, x))); toast(T, "On the shopping list.", () => ids.forEach(i => del("shop", i))); } });

const JAR = '<svg viewBox="0 0 120 140" aria-hidden="true"><g class="jlid"><rect x="28" y="6" width="64" height="16" rx="5" fill="#c98a4b"/><rect x="34" y="2" width="52" height="7" rx="3" fill="#e0a868"/></g><path d="M30 24h60v8c10 6 16 16 16 30v52c0 12-8 20-20 20H34c-12 0-20-8-20-20V62c0-14 6-24 16-30z" fill="rgba(255,255,255,.1)" stroke="rgba(255,255,255,.45)" stroke-width="2.5"/><g class="jck"><circle cx="40" cy="112" r="13" fill="#d49a5a"/><circle cx="66" cy="114" r="13" fill="#c78b4c"/><circle cx="88" cy="110" r="12" fill="#d8a263"/><circle cx="52" cy="90" r="13" fill="#cf9455"/><circle cx="78" cy="88" r="12" fill="#d49a5a"/><circle cx="64" cy="68" r="12" fill="#c98e50"/><g fill="#5a3214"><circle cx="36" cy="108" r="2.2"/><circle cx="44" cy="116" r="2"/><circle cx="62" cy="110" r="2.2"/><circle cx="70" cy="118" r="2"/><circle cx="86" cy="106" r="2"/><circle cx="91" cy="114" r="2"/><circle cx="48" cy="86" r="2.2"/><circle cx="56" cy="94" r="2"/><circle cx="75" cy="84" r="2"/><circle cx="81" cy="92" r="2"/><circle cx="60" cy="65" r="2"/><circle cx="68" cy="71" r="2"/></g></g></svg>';
/* ---------- Wins scrapbook ---------- */
// Cookie jar entries carry loose dates ("29 Nov", "Oct", "since Oct"); all of them are from the 2026 season or later.
function cookieIso(x){ if (x.at) return localIso(new Date(x.at)); const m = String(x.d || "").toLowerCase().match(/(\d{1,2})?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/); return m ? "2026-" + pad(MON3.indexOf(m[2]) + 1) + "-" + pad(Number(m[1]) || 1) : "2026-10-01"; }
function scraps(){ return all("scraps").map(x => Object.assign({own:true}, x)).concat(cjList().map(x => ({t:x.t, n:x.n, date:cookieIso(x), dl:x.d, a:x.a, show:x.show, file:x.file, ft:x.ft}))).sort((a,b) => String(b.date).localeCompare(String(a.date)) || String(b.at||"").localeCompare(String(a.at||""))); }
// One jar (27 Dec 2026, his ask: "win jar should always update fast"): scraps and cookies are the same list everywhere, and every one can be deleted.
const winX = x => '<button class="x" ' + (x.own ? 'data-scx="' + esc(x.id) + '"' : 'data-cjx="' + esc(x.t) + '"') + ' aria-label="Remove ' + esc(x.t) + '">×</button>';
/* The scrapbook you fly through (27 Dec 2026, his pick of three: "fly is sick!!!"). Newest first, each thing sits deeper in the dark and scrolling moves him towards it.
   Shows only what he'd happily talk about: anything marked show:false (money, love, Dad) lives in the cookie jar on Think. Tap one to add a photo, change the words or remove it. */
// A hard thing shows here by its vague name only; the line he wrote for a bad day stays in the jar.
const bookList = () => scraps().filter(x => x.show !== false).map(x => x.src === "hard" ? Object.assign({}, x, {n:""}) : x), mName = m => MONTHS[Number(m.slice(5)) - 1];
const FGAP = 520, FK = .62, flKey = x => x.own ? x.id : "c:" + x.t, flT = x => x.t === "A good one" || x.t === "Photo" ? "" : x.t;
let F = [], flSig = "", flNew = "", flOpen = "", flPick = "", flRaf = 0;
const flPics = {};
// A small copy for flying, made once per photo; the full one stays put for printing.
async function flPic(p){ if (p.startsWith("data:")) return p; if (flPics[p]) return flPics[p]; if (!sb) return "";
  return flPics[p] = (async () => { try{ const r = await sb.storage.from("drops").download(p); if (r.error) throw r.error; return URL.createObjectURL(await shrink(r.data, 1200)); }catch(e){ delete flPics[p]; return ""; } })(); }
async function flLoad(el){ const im = el && el.querySelector("img[data-fp]"); if (!im || im.src || im.dataset.b) return; im.dataset.b = 1; const u = await flPic(im.dataset.fp); im.dataset.b = ""; if (u) im.src = u; }
const flWhen = x => x.dl || fmt(x.date);
function flCard(x, i){ const t = flT(x), pic = x.file && x.ft !== "aud"; return '<div class="fp ' + (pic ? "ph" : "k" + i % 5) + (t.length > 52 ? " long" : "") + '">' + (pic ? '<img alt="" data-fp="' + esc(x.file) + '">' : "") + '<div class="fin"><small>' + esc(flWhen(x)) + '</small>' + (t ? '<h2>' + esc(t) + '</h2>' : "") + (x.n ? '<p>' + esc(x.n) + '</p>' : "") + '</div></div>'; }
function renderWins(){ const S = bookList(), sig = JSON.stringify(S), fl = $("fl");
  if (sig !== flSig){ flSig = sig; F = []; [...new Set(S.map(x => x.date.slice(0,7)))].forEach(m => { const L = S.filter(x => x.date.slice(0,7) === m); F.push({h:mName(m), m, s:m.slice(0,4) + " · " + L.length + (L.length === 1 ? " good thing" : " good things")}); L.forEach(x => F.push(Object.assign({m}, x))); });
    if (S.length) F.push({h:"The start", s:"More to come"}); else F.push({h:"Empty", s:"Add your first photo"});
    document.querySelectorAll("#sg .fy").forEach(x => x.remove());
    let at = 0; F.forEach((x,i) => { const e = document.createElement(x.h ? "div" : "button"); e.className = "fy" + (x.h ? " fh" : ""); if (!x.h){ e.type = "button"; e.dataset.fo = flKey(x); e.setAttribute("aria-label", (flT(x) || "Photo") + ", " + flWhen(x)); } e.innerHTML = x.h ? '<b>' + esc(x.h) + '</b><span>' + esc(x.s) + '</span>' : flCard(x, i); x.e = e; x.z = at; at += x.h ? FGAP*2 : FGAP; x.x = x.h ? 0 : (i % 2 ? 1 : -1)*(5 + (i*13) % 5); x.y = x.h ? -37 : (i*29) % 18 - 9; $("sg").append(e); });
    $("ln").style.height = Math.round((F[F.length - 1].z + 90)*FK) + "px"; $("sc-months").innerHTML = F.filter(x => x.h && x.m).map(x => '<button class="chip" data-scm="' + x.m + '">' + esc(x.h) + '</button>').join(""); }
  if (flNew){ const i = F.findIndex(x => !x.h && flKey(x) === flNew); if (i >= 0){ flNew = ""; flGo(i); } }
  flDraw(); }
function flGo(i, slow){ if (i >= 0) $("fl").scrollTo({top:Math.max(0, (F[i].z + (F[i].h ? 0 : 130))*FK), behavior:slow ? "smooth" : "instant"}); }
function flDraw(){ const fl = $("fl"), cam = fl.scrollTop/FK - 150, w = Math.min(fl.clientWidth, 560)/100; let cur = "";
  F.forEach(x => { const d = x.z - cam + 420, on = d > 95 && d < 2900, s = x.e.style; s.visibility = on ? "" : "hidden"; if (x.h && x.m && d < 900) cur = x.m; if (!on) return; const k = 420/d;
    s.transform = "translate(" + (x.x*k*w*1.25).toFixed(1) + "px," + (x.y*k*w).toFixed(1) + "px) scale(" + k.toFixed(4) + ")"; s.zIndex = 3000 - Math.round(d); s.opacity = d < 260 ? Math.max(0, (d - 95)/165) : Math.min(1, (2900 - d)/1500); s.pointerEvents = d < 220 || d > 1500 ? "none" : ""; if (d < 2700) flLoad(x.e); });
  cur = cur || (F[0] || {}).m; const B = $("sc-months"); B.querySelectorAll(".chip").forEach(c => { const on = c.dataset.scm === cur; if (on && !c.classList.contains("on")) B.scrollTo({left:c.offsetLeft - B.offsetLeft - (B.clientWidth - c.offsetWidth)/2, behavior:"smooth"}); c.classList.toggle("on", on); }); $("fl-hint").style.opacity = fl.scrollTop < 30 && F.length > 2 ? 1 : 0; }
$("fl").addEventListener("scroll", () => { cancelAnimationFrame(flRaf); flRaf = requestAnimationFrame(flDraw); }, {passive:true});
window.addEventListener("resize", () => { if (route === "wins") flDraw(); });
/* One card, opened. */
const flFind = k => bookList().find(x => flKey(x) === k);
function flSet(k, ch){ if (!k.startsWith("c:")){ update("scraps", k, ch); return k; } const t = k.slice(2), L = cjList(), i = L.findIndex(c => c.t === t); if (i < 0) return k; set("meta","cookies",Object.assign({}, get("meta","cookies"), {list:L.map((c,j) => j === i ? Object.assign({}, c, ch) : c)})); return "c:" + (ch.t || t); }
function flShow(k){ const x = flFind(k); if (!x) return; flOpen = k; const pic = x.file && x.ft !== "aud", i = F.findIndex(y => !y.h && flKey(y) === k); $("fo").className = "fo " + (pic ? "ph" : "k" + i % 5); $("fo-img").hidden = !pic; $("fo-img").removeAttribute("src"); if (pic) flPic(x.file).then(u => { if (u && flOpen === k) $("fo-img").src = u; });
  $("fo-when").textContent = flWhen(x); $("fo-t").value = flT(x); $("fo-n").textContent = x.n || ""; $("fo-pic").textContent = pic ? "Change photo" : "Add a photo"; const X = $("fo-del"); delete X.dataset.scx; delete X.dataset.cjx; if (x.own) X.dataset.scx = x.id; else X.dataset.cjx = x.t; $("fo").hidden = false; document.body.classList.add("padon"); grow($("fo-t")); }
function flClose(keep){ if (!flOpen) return; const k = flOpen, x = flFind(k), v = $("fo-t").value.trim().replace(/\s*\n\s*/g, " "); flOpen = ""; $("fo-t").blur(); $("fo").hidden = true; document.body.classList.remove("padon"); if (keep && x && v && v !== flT(x)) flSet(k, {t:v}); render(); }
$("fo-x").addEventListener("click", () => flClose(true)); $("fo-del").addEventListener("click", () => flClose(false)); $("fo-t").addEventListener("input", () => grow($("fo-t")));
$("fo-t").addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); $("fo-t").blur(); } });
document.addEventListener("keydown", e => { if (e.key === "Escape" && flOpen) flClose(true); });
window.addEventListener("hashchange", () => { if (flOpen) flClose(true); });
$("sg").addEventListener("click", e => { const b = e.target.closest("[data-fo]"); if (b) flShow(b.dataset.fo); });
$("fo-pic").addEventListener("click", () => { flPick = flOpen; $("bk-img").click(); });
$("bk-add").addEventListener("click", () => { flPick = ""; });
$("bk-img").addEventListener("change", async e => { const f = e.target.files[0], k = flPick; flPick = ""; if (!k || !f) return; e.stopImmediatePropagation(); e.target.value = ""; $("fo-pic").textContent = "Saving…";
  try{ dropClear(); dropBlob = await shrink(f); dropFt = "img"; const file = await dropUpload(); dropClear(); const nk = flSet(k, {file, ft:"img"}); if (flOpen === k) { const typed = $("fo-t").value; flSig = ""; renderWins(); flShow(nk); $("fo-t").value = typed; grow($("fo-t")); } render(); }catch(err){ dropClear(); $("fo-pic").textContent = "No signal, try again"; } });
$("bk-add").addEventListener("click", () => $("bk-img").click());
$("bk-img").addEventListener("change", async e => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; try{ const b = await shrink(f); dropClear(); dropBlob = b; dropFt = "img"; dropShow(); padOpen({kind:"win", book:true}); }catch(err){ toast($("sc-toast"), "Couldn't read that photo."); } });
document.addEventListener("click", e => { const m = e.target.closest("[data-scm]"); if (m){ flGo(F.findIndex(x => x.h && x.m === m.dataset.scm), true); return; }
  const x = e.target.closest("[data-scx],[data-cjx]"); if (!x) return; const inJar = !!x.closest("#cj-list"); let undo;
  if (x.dataset.scx){ const id = x.dataset.scx, keep = get("scraps", id); del("scraps", id); undo = () => set("scraps", id, keep); }
  else { const old = cjList(), at = old.findIndex(c => c.t === x.dataset.cjx); if (at < 0) return; const c = old[at]; set("meta","cookies",{list:old.filter((_,i) => i !== at)}); undo = () => { const L = cjList().slice(); L.splice(at, 0, c); set("meta","cookies",{list:L}); }; }
  cjOrder = []; cjI = 0; if (inJar) cjRenderAll(); setTimeout(() => { const T = $(inJar ? "cj-toast" : "sc-toast"); if (T) toast(T, "Removed.", () => { undo(); if (inJar) cjRenderAll(); }); }, 80); });

/* ---------- Daily check (1 Jan 2027, his pick): one small sheet, tick what was true, Done ----------
   meta/yn.items [{id, q, good:"yes"|"no", s: the line shown, am: asked in the morning, note, auto:"move"}] lives in Supabase only, never here.
   Saved on daily/<date>.yn as the answer to q. An empty tick is a no only once he taps Done; a day without Done stays blank. No points. */
let ynL = [], ynD = {}, ynDay = "", ynThen = null;
const ynItems = () => ((get("meta","yn") || {}).items || []).filter(x => x && x.id && x.s).slice(0,5);
const ynAm = () => { const h = new Date().getHours(); return h >= DAY_START_H && h < 17; };
const ynAns = () => (get("daily", todayIso()) || {}).yn || {};
const ynAuto = x => x.auto === "move" && (all("wins").some(w => w.date === todayIso() && SESS.includes(w.key)) || all("sets").some(s => s.date === todayIso() && (s.ex || []).length));
const ynAsk = am => ynItems().filter(x => !am || x.am), ynDue = am => { const a = ynAns(); return ynAsk(am).filter(x => !a[x.id]); };
function renderYn(){ const el = $("home-yn"), am = ynAm(), n = ynDue(am).length; el.hidden = !ynAsk(am).length; el.classList.toggle("ok", !n);
  el.innerHTML = '<span>' + (am ? "This morning" : "Today") + (n ? ' <span>· ' + n + ' to tick</span>' : "") + '</span><em>' + (n ? "›" : "✓") + '</em>'; }
function ynOpen(am, then){ const due = ynDue(am), a = ynAns(); ynL = due.length ? due : ynAsk(am); ynDay = todayIso(); ynThen = then || null; ynD = {}; ynL.forEach(x => { ynD[x.id] = ynAuto(x) || a[x.id] === x.good; });
  $("yn-det").innerHTML = '<h2>' + (am ? "This morning" : "Today") + '</h2>' + ynL.map(x => { const sub = ynAuto(x) ? "From your log" : x.note || ""; return '<button type="button" class="ynr" role="checkbox" aria-checked="' + !!ynD[x.id] + '" data-yn="' + esc(x.id) + '"><span>' + esc(x.s) + (sub ? '<small>' + esc(sub) + '</small>' : "") + '</span><i aria-hidden="true">✓</i></button>'; }).join("") + '<button type="button" class="btn solid" id="yn-done">Done</button>' + (then ? '<button type="button" class="ynskip" id="yn-skip">Skip to writing</button>' : "");
  $("ynsheet").hidden = false; document.body.classList.add("padon"); }
function ynShut(){ ynL = []; ynThen = null; $("ynsheet").hidden = true; document.body.classList.remove("padon"); }
// Before Tonight: whatever is still blank today, then straight on. Called from the tap itself so the keyboard opens.
function ynFirst(go){ if (ynDue(false).length) ynOpen(false, go); else go(); }
function ynSave(){ const cur = get("daily", ynDay) || {}, yn = Object.assign({}, cur.yn); ynL.forEach(x => { yn[x.id] = ynD[x.id] ? x.good : x.good === "yes" ? "no" : "yes"; }); set("daily", ynDay, Object.assign({date:ynDay}, cur, {yn})); }
$("home-yn").addEventListener("click", () => ynOpen(ynAm()));
$("ynsheet").addEventListener("click", e => { const b = e.target.closest("[data-yn]"), then = ynThen;
  if (b){ const k = b.dataset.yn; ynD[k] = !ynD[k]; b.setAttribute("aria-checked", ynD[k]); return; }
  if (e.target.id === "yn-done"){ ynSave(); ynShut(); if (then) then(); return; }
  if (e.target.id === "yn-skip"){ ynShut(); if (then) then(); return; }
  if (e.target.id === "ynsheet") ynShut(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("ynsheet").hidden) ynShut(); });
window.addEventListener("hashchange", () => { if (!$("ynsheet").hidden) ynShut(); });

/* ---------- Hard things (1 Jan 2027, his spec) ----------
   One gold card on Home, three at a time. meta/hard holds the week's six (written by Win the week), hard/<id> what he did with each one,
   scraps/hard-<id> the gold cookie. No points, no streaks. The front stays vague; the real words show only after a tap.
   Size, picked time and a running timer live on this phone (lifeos-hard) until he ticks or bins. */
const HD_KIND = {read:"Read", think:"One problem", run:"Run", film:"Film", write:"Write"};
const HD_SH = {read:"M30 22C23 15 13 14 6 17V49C14 46 24 47 30 53C36 47 46 46 54 49V17C47 14 37 15 30 22Z", film:"M20 8H40Q47 8 47 15V25Q47 32 40 32H36V56H24V32H20Q13 32 13 25V15Q13 8 20 8Z", write:"M30 4L43 33Q41 46 35 55H25Q19 46 17 33Z", run:"M7 20Q13 26 20 18L25 13L39 31Q55 34 55 45V52H7Z", think:"M30 8A21 21 0 1 1 29.9 8Z"};
const HD_DT = {run:'<path d="M7 46H55" stroke="#0005" stroke-width="2"/><path d="M26 24l6-4M30 29l6-4M34 34l6-4" stroke="#fff9" stroke-width="2" stroke-linecap="round"/>', read:'<path d="M30 22V53M12 24q8-1 13 3M12 32q8-1 13 3M48 24q-8-1-13 3M48 32q-8-1-13 3" fill="none" stroke="#0003" stroke-width="1.6"/>', film:'<circle cx="30" cy="20" r="8.5" fill="#10211d"/><circle cx="30" cy="20" r="5" fill="#2f6b5c"/><circle cx="28" cy="18" r="1.8" fill="#fff"/><rect x="27.5" y="40" width="5" height="5" rx="2.5" fill="#7a1f14"/>', write:'<path d="M30 8V31" stroke="#0006" stroke-width="1.6"/><circle cx="30" cy="34" r="3.4" fill="#10211d"/>', think:'<path d="M23.5 24q0-7.5 7-7.5t7 6.5q0 4.5-4 6.5-3.2 1.8-3.2 5.2" fill="none" stroke="#3b2205" stroke-opacity=".7" stroke-width="3.6" stroke-linecap="round"/><circle cx="30.3" cy="41.5" r="2.4" fill="#3b2205" fill-opacity=".7"/>'};
const hdIcon = (k, i) => { const g = "hdg" + i; k = HD_SH[k] ? k : "think"; return '<svg viewBox="0 0 60 80" aria-hidden="true"><defs><linearGradient id="' + g + '" x1="0" x2="1" y1="0" y2=".5"><stop offset="0" stop-color="#f0bd4f"/><stop offset=".28" stop-color="#fff6cf"/><stop offset=".55" stop-color="#f0bd4f"/><stop offset=".85" stop-color="#a66a16"/><stop offset="1" stop-color="#ffe39a"/></linearGradient></defs><rect x="26" y="48" width="8" height="17" fill="#a66a16"/><path d="' + HD_SH[k] + '" fill="url(#' + g + ')" stroke="#fff6cf" stroke-width=".8"/>' + HD_DT[k] + '<path d="M20 60h20l3 5H17z" fill="url(#' + g + ')"/><rect x="14" y="64" width="32" height="13" rx="2" fill="#0b1d19" stroke="#2f5b4e"/><rect x="21" y="68" width="18" height="5" rx="1" fill="#f0bd4f"/></svg>'; };
let hdL = Object.assign({order:[], on:{}}, ls("lifeos-hard") || {}), hdAt = 0, hdMode = "", hdBinned = "", hdSig = "", hdBusy = false, hdOpen = "", hdCur = "", hdT = [], hdAC = null, hdRaf = 0;
const hdStill = () => matchMedia("(prefers-reduced-motion:reduce)").matches;
const hdItems = () => ((get("meta","hard") || {}).items || []).filter(x => x && x.id);
const hdSave = () => ls("lifeos-hard", hdL);
function hdPut(id, patch){ const keep = new Set(hdItems().map(x => x.id)); Object.keys(hdL.on).forEach(k => { if (!keep.has(k)) delete hdL.on[k]; }); hdL.on[id] = Object.assign({}, hdL.on[id], patch); hdSave(); }
// The first three with no hard doc yet. A new one takes the empty place, so the other two never jump.
function hdNow(){ const L = hdItems(), ids = L.filter(x => !get("hard", x.id)).slice(0,3).map(x => x.id), o = [0,1,2].map(i => ids.includes(hdL.order[i]) ? hdL.order[i] : null), rest = ids.filter(x => !o.includes(x));
  const out = o.map(x => x || rest.shift()).filter(Boolean); if (out.join() !== hdL.order.join()){ hdL.order = out; hdSave(); } return out.map(id => hdView(L.find(x => x.id === id))); }
function hdView(it){ const on = hdL.on[it.id] || {}, sm = it.small || [], size = Math.min(on.size || 0, sm.length), s = size ? sm[size-1] : it;
  return {id:it.id, kind:it.kind, area:it.area || "", done:it.done || "", front:s.front || it.front, t:s.t || it.t, mins:Number(s.mins) || Number(it.mins) || 60, size, more:size < sm.length, slots:it.slots || [], slot:on.slot || null}; }
const hdFind = id => { const it = hdItems().find(x => x.id === id); return it ? hdView(it) : null; };
const hdWeek = () => all("hard").filter(x => x.state === "done" && x.date >= mondayIso()).length;
const hdDur = m => ({45:"45 minutes", 60:"1 hour", 90:"90 minutes", 120:"2 hours", 135:"2¼ hours", 180:"3 hours"}[m] || (m < 60 ? m + " minutes" : Math.floor(m/60) + " h" + (m % 60 ? " " + m % 60 : "")));
const hdWhen = s => { const d = new Date(s.start), n = Math.round((new Date(localIso(d) + "T12:00") - new Date(localIso(new Date()) + "T12:00"))/864e5); return (n === 0 ? "Today" : d.toLocaleDateString("en-GB", {weekday:"short"}) + (n > 6 ? " " + d.getDate() : "")) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); };
function hdSlots(v){ const taken = hdL.order.filter(x => x !== v.id).map(x => ((hdL.on[x] || {}).slot || {}).start); return v.slots.filter(s => s && new Date(s.start) > new Date() && !taken.includes(s.start) && (!s.end || new Date(s.end) - new Date(s.start) >= v.mins*60000)).slice(0,3); }
// His calendar gets the vague name only: other people can see that calendar.
const hdCal = (v, s) => { const f = d => d.toISOString().replace(/[-:]|\.\d{3}/g, ""), a = new Date(s.start); return "https://calendar.google.com/calendar/render?action=TEMPLATE&text=" + encodeURIComponent(v.front) + "&dates=" + f(a) + "/" + f(new Date(a.getTime() + v.mins*60000)); };
const hdChips = v => hdSlots(v).map(s => '<a role="button" href="' + esc(hdCal(v, s)) + '" target="_blank" rel="noopener" data-hdslot="' + esc(s.start) + '" data-hdid="' + esc(v.id) + '" aria-pressed="' + (!!v.slot && v.slot.start === s.start) + '">' + esc(hdWhen(s)) + '</a>').join("");
function hdFoot(L){ const v = L[hdAt];
  if (hdMode === "why") return '<div class="hdwhy"><span>Why?</span><button type="button" data-hdwhy="vague">Vague</button><button type="button" data-hdwhy="too big">Too big</button><button type="button" data-hdwhy="not me">Not me</button></div>';
  if (!v) return "";
  const ch = hdChips(v); if (hdMode === "when" && ch) return '<div class="hdwhy hdtimes">' + ch + '</div>';
  return '<div class="hdft"><button type="button" data-hdbin="1">Bin it</button><span class="hddots" aria-hidden="true">' + L.map((_,i) => '<i class="' + (i === hdAt ? "on" : "") + '"></i>').join("") + '</span>' + (ch || v.slot ? '<button type="button" data-hdtime="1">' + (v.slot ? "✓ " + esc(hdWhen(v.slot)) : "Pick a time") + '</button>' : "<span></span>") + '</div>'; }
function renderHard(){ const el = $("home-hard"), L = hdNow(); hdAt = Math.max(0, Math.min(hdAt, L.length - 1)); const wk = hdWeek();
  const small = wk ? wk + " done this week. Again?" : "Hard thing";
  const html = (L.length ? '<div class="hdsl" id="hd-sl" tabindex="0" aria-label="Hard things, swipe sideways">' + L.map((v,i) => '<div class="hdit" data-hdi="' + esc(v.id) + '"><button type="button" class="hdface" data-hdopen="' + esc(v.id) + '">' + hdIcon(v.kind, i) + '<span><small>' + small + '</small><b>' + esc(v.front) + '</b></span></button><button type="button" class="hdtick" data-hddone="' + esc(v.id) + '" aria-label="Mark done: ' + esc(v.front) + '">✓</button></div>').join("") + '</div>' :
    '<div class="hdit hdout"><div class="hdface"><span class="jarart">' + JAR + '</span><span><small>' + (wk ? wk + " done this week" : "Hard things") + '</small><b>New ones on Sunday</b></span></div></div>') + '<div id="hd-foot">' + hdFoot(L) + '</div>';
  if (html === hdSig && el.firstChild) return; hdSig = html; el.innerHTML = html;
  const sl = $("hd-sl"); if (!sl) return; sl.scrollLeft = hdAt*sl.clientWidth;
  sl.addEventListener("scroll", () => { const i = Math.max(0, Math.min(L.length - 1, Math.round(sl.scrollLeft/(sl.clientWidth || 1)))); if (i === hdAt) return; hdAt = i; hdMode = ""; $("hd-foot").innerHTML = hdFoot(L); hdSig = ""; }, {passive:true});
  sl.addEventListener("keydown", e => { const k = {ArrowRight:1, ArrowLeft:-1}[e.key]; if (k && e.target === sl){ e.preventDefault(); sl.scrollTo({left:(hdAt + k)*sl.clientWidth, behavior:hdStill() ? "auto" : "smooth"}); } }); }
function hdDetail(id){ const v = hdFind(id); if (!v) return hdShut(); hdOpen = id; const ch = hdChips(v);
  $("hd-det").innerHTML = '<div class="lab"><span>' + esc(HD_KIND[v.kind] || "Hard thing") + ' · ' + hdDur(v.mins) + '</span><span>' + esc(v.area) + '</span></div><h2>' + esc(v.t) + '</h2>' + (v.done ? '<p><b>Done when:</b> ' + esc(v.done) + '</p>' : "") + (ch ? '<div class="hdsls" role="group" aria-label="Put it in your calendar">' + ch + '</div>' : "") + '<p class="hdnet" id="hd-net" aria-live="polite"></p>' +
    '<button type="button" class="btn hdgo" data-hddone="' + esc(id) + '">I did it</button><div class="hdtwo"><button type="button" data-hdclose="1">Close</button>' + (v.more ? '<button type="button" data-hdsmall="' + esc(id) + '">Make it smaller</button>' : "") + '</div>';
  $("hdsheet").hidden = false; document.body.classList.add("padon"); }
function hdShut(){ hdOpen = ""; $("hdsheet").hidden = true; document.body.classList.remove("padon"); }
/* Sound, only ever after a tap. */
function hdWake(){ try{ hdAC = hdAC || new (window.AudioContext || window.webkitAudioContext)(); hdAC.resume(); }catch(e){} }
function hdTone(f, t, d, v, type){ if (!hdAC) return; const o = hdAC.createOscillator(), g = hdAC.createGain(), n = hdAC.currentTime + t; o.type = type || "sine"; o.frequency.value = f; g.gain.setValueAtTime(0, n); g.gain.linearRampToValueAtTime(v, n + .015); g.gain.exponentialRampToValueAtTime(.0001, n + d); o.connect(g).connect(hdAC.destination); o.start(n); o.stop(n + d); }
/* Drawing: the cookie, and a jar that fills. */
const hdRnd = n => { const x = Math.sin(n*127.1 + 3.7)*43758.5453; return x - Math.floor(x); }, hdMix = (a, b, p) => "rgb(" + a.map((v,i) => Math.round(v + (b[i] - v)*p)) + ")";
function hdFit(c, h){ const w = c.clientWidth || 340, d = Math.min(2, devicePixelRatio || 1); c.width = w*d; c.height = h*d; c.style.height = h + "px"; const x = c.getContext("2d"); x.setTransform(d,0,0,d,0,0); return [x, w]; }
function hdCookie(x, r, bake, gold, s){ x.save(); x.beginPath(); for (let i = 0; i <= 60; i++){ const a = i/60*6.2832, q = r*(1 + Math.sin(a*5 + s)*.014 + Math.sin(a*9 + s*2)*.011); x.lineTo(Math.cos(a)*q, Math.sin(a)*q); } x.closePath();
  const g = x.createRadialGradient(-r*.35, -r*.4, r*.1, 0, 0, r); if (gold){ g.addColorStop(0, hdMix([246,232,200],[255,236,170],bake)); g.addColorStop(.6, hdMix([238,220,184],[240,184,78],bake)); g.addColorStop(1, hdMix([214,194,156],[176,106,28],bake)); } else { g.addColorStop(0, "#dba868"); g.addColorStop(1, "#a56a34"); }
  x.fillStyle = g; x.fill(); if (gold && bake > .98){ x.lineWidth = r*.07; x.strokeStyle = "#fff0b8"; x.stroke(); } x.clip();
  const n = gold ? 8 : 5; for (let i = 0; i < n; i++){ if (gold && bake < i/n*.7) continue; const a = i*2.4 + s, q = r*Math.sqrt((i + .5)/n)*.82, cx = Math.cos(a)*q, cy = Math.sin(a)*q, cr = r*(.11 + hdRnd(s + i*3)*.05); x.fillStyle = "#54290f"; x.beginPath(); x.arc(cx,cy,cr,0,7); x.fill(); x.fillStyle = "rgba(255,220,170,.4)"; x.beginPath(); x.arc(cx - cr*.3, cy - cr*.35, cr*.3, 0, 7); x.fill(); } x.restore(); }
function hdJar(c, H, sizes, plain){ const [x, W] = hdFit(c, H), cx = W/2, L = cx - 112, R = cx + 112, T = 66, B = H - 12, balls = [], k0 = Math.min(1, Math.sqrt(22/Math.max(1, sizes.length))), rad = z => [20,17,14][Math.min(2, z || 0)]*k0, still = hdStill();
  const put = (r, gold, s) => { const b = {x:cx + (hdRnd(s) - .5)*120, y:B - 20 - balls.length*7, r, gold, s, a:hdRnd(s)*6}; b.px = b.x; b.py = b.y; balls.push(b); return b; };
  for (let i = 0; i < plain; i++) put(11, false, i + 1); sizes.slice(0,-1).forEach((z,i) => put(rad(z), true, i + 50));
  const step = () => { for (const b of balls){ const vx = (b.x - b.px)*.985, vy = (b.y - b.py)*.985; b.px = b.x; b.py = b.y; b.x += vx; b.y += vy + .42; b.a += vx/b.r; }
    for (let k = 0; k < 7; k++) for (let i = 0; i < balls.length; i++){ const a = balls[i]; for (let j = i + 1; j < balls.length; j++){ const b = balls[j], dx = b.x - a.x, dy = b.y - a.y, m = a.r + b.r, q = dx*dx + dy*dy; if (q < m*m && q > 0){ const d = Math.sqrt(q), o = (m - d)/d*.5, w = b.r/m*2; a.x -= dx*o*w; a.y -= dy*o*w; b.x += dx*o*(2-w); b.y += dy*o*(2-w); } }
      if (a.y > T - 10){ const cr = 30, inx = a.y > B - cr ? Math.max(0, cr - Math.sqrt(Math.max(0, cr*cr - (a.y - B + cr)**2))) : 0; a.x = Math.max(L + a.r + inx*.6, Math.min(R - a.r - inx*.6, a.x)); } if (a.y > B - a.r){ a.y = B - a.r; a.px += (a.x - a.px)*.3; } } };
  for (let i = 0; i < 400; i++) step(); balls.forEach(b => { b.px = b.x; b.py = b.y; });
  let lid = 0, want = 0, crumbs = [], n = 0, fresh = null; const rr = (X,Y,w,h,r) => { x.beginPath(); x.roundRect ? x.roundRect(X,Y,w,h,r) : x.rect(X,Y,w,h); };
  const draw = () => { x.clearRect(0,0,W,H); const gl = x.createRadialGradient(cx,200,20,cx,200,190); gl.addColorStop(0, "rgba(240,170,80," + (.2 + Math.min(.35, sizes.length*.02)) + ")"); gl.addColorStop(1, "rgba(240,170,80,0)"); x.fillStyle = gl; x.fillRect(0,0,W,H);
    rr(L-6,T-4,236,B-T+10,40); x.fillStyle = "rgba(24,14,8,.55)"; x.fill();
    for (const b of balls){ x.save(); x.translate(b.x,b.y); if (b === fresh){ x.shadowColor = "#ffd980"; x.shadowBlur = 26; } x.rotate(b.a); hdCookie(x,b.r,1,b.gold,b.s); x.restore(); }
    rr(L-6,T-4,236,B-T+10,40); x.fillStyle = "rgba(225,255,240,.05)"; x.fill(); x.lineWidth = 3; x.strokeStyle = "rgba(235,255,246,.6)"; x.stroke(); x.lineCap = "round"; x.lineWidth = 7; x.strokeStyle = "rgba(255,255,255,.3)"; x.beginPath(); x.moveTo(L+9,T+42); x.lineTo(L+9,B-74); x.stroke(); x.lineWidth = 5; x.beginPath(); x.moveTo(L+9,B-58); x.lineTo(L+9,B-46); x.stroke();
    rr(L+14,T-18,196,16,6); x.fillStyle = "rgba(225,255,240,.2)"; x.fill(); x.save(); x.translate(cx + lid*205, T-30); x.rotate(lid*.1); rr(-108,-16,216,28,9); const lg = x.createLinearGradient(0,-16,0,12); lg.addColorStop(0,"#e3ab6a"); lg.addColorStop(1,"#a8682f"); x.fillStyle = lg; x.fill(); rr(-22,-30,44,16,8); x.fillStyle = "#e8b678"; x.fill(); x.restore();
    for (const p of crumbs){ x.globalAlpha = Math.max(0,p.l); x.fillStyle = p.c; x.beginPath(); x.arc(p.x,p.y,p.r,0,7); x.fill(); } x.globalAlpha = 1; };
  const loop = () => { if (!c.isConnected){ hdRaf = 0; return; } step(); lid += (want - lid)*.16; crumbs = crumbs.filter(p => (p.x += p.vx, p.y += p.vy, p.vy += .25, (p.l -= .016) > 0)); draw(); hdRaf = n-- > 0 ? requestAnimationFrame(loop) : 0; }, go = k => { n = k; if (!hdRaf) hdRaf = requestAnimationFrame(loop); };
  const z = sizes[sizes.length-1], sd = sizes.length + 49; draw();
  if (still){ put(rad(z), true, sd); for (let k = 0; k < 200; k++) step(); draw(); }
  else { want = 1; go(420); hdT.push(setTimeout(() => { fresh = put(rad(z), true, sd); fresh.x = fresh.px = cx - 20; fresh.y = -26; fresh.py = -34; }, 380), setTimeout(() => { for (let k = 0; k < 46; k++) crumbs.push({x:cx-20, y:T+30, vx:(Math.random()-.5)*9, vy:-Math.random()*8, r:1.5 + Math.random()*3, l:1, c:k % 3 ? "#f3c667" : "#fff3c4"}); balls.forEach(b => { if (b !== fresh) b.py = b.y + Math.random()*7; }); }, 700), setTimeout(() => { want = 0; }, 1500)); }
  c.addEventListener("click", () => { if (still) return; hdWake(); hdTone(160,0,.12,.12); balls.forEach(b => { b.px = b.x + (Math.random()-.5)*9; b.py = b.y + Math.random()*13; }); go(260); }); }
function hdConfetti(root){ const c = document.createElement("canvas"); c.className = "hdconf"; root.append(c); const W = c.width = innerWidth, H = c.height = innerHeight, x = c.getContext("2d"), C = ["#ffe795","#f6bd49","#6dffb0","#fff","#ff7d5c","#7fd8ff"], A = [];
  const burst = (X,Y,n,dir) => { for (let i = 0; i < n; i++){ const a = -1.57 + dir + (Math.random()-.5)*1.1, v = 9 + Math.random()*15; A.push({x:X, y:Y, vx:Math.cos(a)*v, vy:Math.sin(a)*v, w:5 + Math.random()*7, h:8 + Math.random()*9, r:Math.random()*6, s:(Math.random()-.5)*.35, c:C[i%6]}); } };
  burst(0,H*.8,80,.45); burst(W,H*.8,80,-.45); hdT.push(setTimeout(() => burst(W/2,H*.35,90,0), 700)); const t0 = performance.now();
  const f = t => { x.clearRect(0,0,W,H); for (const p of A){ p.vx *= .975; p.vy = p.vy*.975 + .27; p.x += p.vx; p.y += p.vy; p.r += p.s; x.save(); x.translate(p.x,p.y); x.rotate(p.r); x.scale(1,Math.cos(p.r*2.3)); x.fillStyle = p.c; x.fillRect(-p.w/2,-p.h/2,p.w,p.h); x.restore(); } if (t - t0 < 4600 && c.isConnected) requestAnimationFrame(f); else c.remove(); }; requestAnimationFrame(f); }
/* Tick: both docs are saved before anything moves, so closing the app mid-party loses nothing. */
function hdWin(id){ const v = hdFind(id); if (!v || get("hard", id)) return; hdShut(); const date = todayIso(), at = nowIso(); hdCur = id; hdMode = "";
  set("hard", id, {state:"done", date, at, kind:v.kind, front:v.front, t:v.t, mins:v.mins, size:v.size, slot:v.slot, why:""}); set("scraps", "hard-" + id, {t:v.front, n:"", a:v.area, date, at, src:"hard"});
  const wk = hdWeek(), J = jarList(), gold = J.filter(x => x.src === "hard" && x.id !== "hard-" + id).reverse().map(x => (get("hard", String(x.id).slice(5)) || {}).size || 0), still = hdStill(), S = $("hd-stage"), ov = $("cjov");
  hdT.forEach(clearTimeout); hdT = []; cancelAnimationFrame(hdRaf); hdRaf = 0; ov.hidden = false; ov.classList.remove("open"); ov.scrollTop = 0; $("cj-stage").hidden = $("cj-list").hidden = true; S.hidden = false; document.body.classList.add("padon");
  S.innerHTML = '<canvas class="hdjar" role="img" aria-label="A gold cookie in your jar"></canvas><div class="hdspot" id="hd-spot"></div>'; hdJar(S.firstChild, innerHeight < 700 ? 270 : 322, gold.concat(v.size), Math.min(24, J.filter(x => x.src !== "hard").length));
  const card = () => { $("hd-spot").innerHTML = '<div class="hdck"><small><span>🍪 Hard thing · ' + esc(fmt(date)) + '</span><span>' + (wk > 1 ? wk + " this week · " : "") + hdDur(v.mins) + '</span></small><b>' + esc(v.front) + '</b><p>That’s in the jar for good.</p><form id="hd-form" autocomplete="off"><input id="hd-line" maxlength="200" aria-label="One line for a bad day" placeholder="One line for a bad day" autocapitalize="sentences"><button type="submit" class="btn">Keep it</button></form><button type="button" class="hdun" data-hdundo="1">Undo, not done yet</button></div>'; ov.scrollTo({top:ov.scrollHeight, behavior:still ? "auto" : "smooth"}); };
  if (still) return card();
  [262,392,523,659,784,1047].forEach((f,i) => hdTone(f, .7 + i*.085, 1.7, .1, i % 2 ? "sine" : "triangle")); hdTone(70,.7,.5,.4); try{ navigator.vibrate && navigator.vibrate([20,60,40]); }catch(e){}
  hdConfetti(S); $("hd-spot").innerHTML = '<div class="hdbang" role="status">' + (["You took<br>the swing","Doubled<br>up","That’s<br>three"][wk-1] || "Unreal") + '</div>'; hdT.push(setTimeout(card, 3000)); }
function hdJarShut(){ if (!hdCur) return; const i = $("hd-line"), n = i ? i.value.trim() : "", id = "hard-" + hdCur; hdCur = ""; if (n && get("scraps", id)) update("scraps", id, {n}); hdT.forEach(clearTimeout); hdT = []; cancelAnimationFrame(hdRaf); hdRaf = 0; $("hd-stage").hidden = true; $("hd-stage").innerHTML = ""; $("cjov").hidden = true; document.body.classList.remove("padon"); render(); }
// The drawn jars turn gold one cookie at a time.
function jarGold(){ const n = all("scraps").filter(x => x.src === "hard").length; document.querySelectorAll(".jck").forEach(g => [...g.children].filter(x => x.tagName === "circle").forEach((c,i) => c.classList.toggle("gold", i < n))); }
document.addEventListener("click", e => { const b = e.target.closest("[data-hdopen],[data-hddone],[data-hdbin],[data-hdtime],[data-hdwhy],[data-hdslot],[data-hdsmall],[data-hdclose],[data-hdundo]"); if (!b){ if (e.target.id === "hdsheet") hdShut(); return; }
  const d = b.dataset; hdWake(); if (hdBusy) return e.preventDefault();
  if (d.hdopen) hdDetail(d.hdopen);
  else if (d.hddone) hdWin(d.hddone);
  else if (d.hdtime){ hdMode = "when"; renderHard(); if (!document.querySelector("#hd-foot .hdtimes")) { const v = hdNow()[hdAt]; hdMode = ""; if (v) hdDetail(v.id); } }
  else if (d.hdwhy){ if (hdBinned && get("hard", hdBinned)) update("hard", hdBinned, {why:d.hdwhy}); hdMode = hdBinned = ""; renderHard(); }
  else if (d.hdbin){ const v = hdNow()[hdAt], el = v && [...document.querySelectorAll("#home-hard .hdit")][hdAt]; if (!v) return; hdBusy = true; hdTone(150,0,.18,.12); el.classList.add("bye");
    setTimeout(() => { hdBusy = false; hdMode = "why"; hdBinned = v.id; set("hard", v.id, {state:"binned", date:todayIso(), at:nowIso(), kind:v.kind, front:v.front, t:v.t, mins:v.mins, size:v.size, slot:v.slot, why:""}); hdSig = ""; renderHard(); }, hdStill() ? 0 : 330); }
  else if (d.hdslot){ const v = hdFind(d.hdid); if (!v) return; const same = v.slot && v.slot.start === d.hdslot;
    if (same){ e.preventDefault(); hdPut(v.id, {slot:null}); }
    else if (!navigator.onLine){ e.preventDefault(); if (hdOpen) $("hd-net").textContent = "No signal. Your calendar needs one."; else b.textContent = "No signal"; return; }
    else { hdPut(v.id, {slot:v.slots.find(s => s.start === d.hdslot)}); hdTone(523,0,.25,.09); hdTone(784,.09,.4,.09); }
    hdMode = ""; setTimeout(() => { renderHard(); if (hdOpen) hdDetail(v.id); }, 0); }
  else if (d.hdsmall){ const v = hdFind(d.hdsmall); if (v){ hdPut(v.id, {size:v.size + 1}); renderHard(); hdDetail(v.id); } }
  else if (d.hdclose) hdShut();
  else if (d.hdundo){ const id = hdCur; del("scraps", "hard-" + id); del("hard", id); if ($("hd-line")) $("hd-line").value = ""; hdJarShut(); } });
document.addEventListener("submit", e => { if (e.target.id === "hd-form"){ e.preventDefault(); hdJarShut(); } });
$("cj-x").addEventListener("click", hdJarShut);
document.addEventListener("keydown", e => { if (e.key !== "Escape") return; if (hdCur) hdJarShut(); else if (hdOpen) hdShut(); });
window.addEventListener("hashchange", () => { if (hdCur) hdJarShut(); if (hdOpen) hdShut(); });

/* ---------- Pie of life ---------- */
const PIE = [["family","Family"],["love","Love"],["friends","Friends"],["body","Body"],["mind","Mind"],["work","Work"],["money","Money"],["fun","Fun"]], PIEC = ["#ff9f7a","#ff7d9c","#ffc76b","#6dffb0","#8fb8ff","#c7a4ff","#7fe3e0","#f3ef8b"];
const pies = () => all("pie").sort((a,b) => b.id.localeCompare(a.id));
const pieAvg = p => (PIE.reduce((a,[k]) => a + (Number(p.s[k])||0), 0)/PIE.length).toFixed(1), pieLow = p => PIE.slice().sort((a,b) => (p.s[a[0]]||0) - (p.s[b[0]]||0))[0];
let pieD = null;
const pieMini = s => '<svg class="piem" viewBox="-60 -60 120 120" aria-hidden="true">' + PIE.map(([k],i) => { const a = -Math.PI/2 + i*Math.PI/4, b = a + Math.PI/4, q = R0 => "M0 0L" + (R0*Math.cos(a)).toFixed(1) + " " + (R0*Math.sin(a)).toFixed(1) + "A" + R0 + " " + R0 + " 0 0 1 " + (R0*Math.cos(b)).toFixed(1) + " " + (R0*Math.sin(b)).toFixed(1) + "Z"; return '<path d="' + q(58) + '" fill="rgba(225,255,240,.07)"/><path d="' + q(Math.max(4, 5.8*(s[k]||0))) + '" fill="' + PIEC[i] + '" stroke="#04130f"/>'; }).join("") + '</svg>';
function pieSvg(s, prev){ const R = 118, n = PIE.length, arc = (i,r) => { const a0 = -Math.PI/2 + i*2*Math.PI/n, a1 = a0 + 2*Math.PI/n; return "M0 0L" + (r*Math.cos(a0)).toFixed(1) + " " + (r*Math.sin(a0)).toFixed(1) + "A" + r + " " + r + " 0 0 1 " + (r*Math.cos(a1)).toFixed(1) + " " + (r*Math.sin(a1)).toFixed(1) + "Z"; };
  return '<svg viewBox="-165 -148 330 296" width="100%" role="img" aria-label="' + PIE.map(([k,t]) => t + " " + (s[k]||0)).join(", ") + '">' + PIE.map(([k,t],i) => { const am = -Math.PI/2 + (i+.5)*2*Math.PI/n, lx = 126*Math.cos(am), ly = 134*Math.sin(am) + 4; return '<path d="' + arc(i,R) + '" fill="rgba(225,255,240,.05)" stroke="rgba(225,255,240,.14)"/><path d="' + arc(i, Math.max(6, R*(s[k]||0)/10)) + '" fill="' + PIEC[i] + '" fill-opacity=".85" stroke="#04130f" stroke-width="1.5"/>' + (prev ? '<path d="' + arc(i, R*(prev[k]||0)/10) + '" fill="none" stroke="#fff" stroke-dasharray="3 4" stroke-opacity=".7"/>' : "") + '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" text-anchor="' + (Math.cos(am) > .5 ? "start" : Math.cos(am) < -.5 ? "end" : "middle") + '" fill="currentColor" font-size="12.5">' + t + '</text>'; }).join("") + '</svg>'; }
function pieDraw(){ const P = pies(), prev = P.find(p => p.id !== todayIso()), low = pieLow({s:pieD}), touched = pieD._t || P.length; const s = Object.assign({}, pieD); delete s._t; $("pie-svg").innerHTML = pieSvg(s, prev && prev.s); $("pie-avg").textContent = pieAvg({s}); $("pie-read").textContent = touched ? "Thinnest slice: " + low[1] + ". Pick one small thing for it this week." + (prev ? " Dotted line: " + fmt(prev.id) + "." : "") : "Move each slider. First number that comes is the right one."; }
function renderPie(){ const P = pies(), last = P[0]; if (!pieD) pieD = Object.assign({}, last ? last.s : Object.fromEntries(PIE.map(([k]) => [k,5])));
  $("pie-when").textContent = last ? "last: " + fmt(last.id) : "first time"; if (!(document.activeElement && document.activeElement.dataset && document.activeElement.dataset.pk)) $("pie-rows").innerHTML = PIE.map(([k,t],i) => '<label class="pierow"><span><i style="background:' + PIEC[i] + '"></i>' + t + '</span><input type="range" min="1" max="10" step="1" value="' + pieD[k] + '" data-pk="' + k + '" aria-label="' + t + '" style="accent-color:' + PIEC[i] + '"><b>' + pieD[k] + '</b></label>').join(""); pieDraw(); }
document.addEventListener("input", e => { const k = e.target.dataset && e.target.dataset.pk; if (!k) return; pieD[k] = Number(e.target.value); pieD._t = 1; e.target.nextElementSibling.textContent = e.target.value; pieDraw(); });
$("pie-save").addEventListener("click", () => { const s = Object.assign({}, pieD); delete s._t; set("pie", todayIso(), {date:todayIso(), s, at:nowIso()}); xpTick("pie-" + todayIso(), true, {key:"pie", label:"Scored the pie of life", xp:10}, $("pie-save")); $("pie-toast").textContent = "Saved. Next time you'll see what moved."; });

let raf = 0;
const R = {home:renderHome, gravity:renderGravity, tonight:renderTonight, body:renderBody, money:renderMoney, think:renderThink, people:renderPeople, wish:renderWish, admin:renderAdmin, wins:renderWins, pie:renderPie};
/* Every fold says what it does (30 Nov 2026, his note: "easier to toggle and KNOW what im toggling, the text on those are always small"). Strips the old ▾ and adds a Show/Hide pill via CSS. */
function tidyToggles(){ document.querySelectorAll("details > summary:not(.tg):not(.hrow)").forEach(sm => { sm.classList.add("tg"); sm.querySelectorAll("span").forEach(sp => { if (/^\s*[▾▴]\s*$/.test(sp.textContent)) sp.remove(); }); sm.childNodes.forEach(n => { if (n.nodeType === 3) n.textContent = n.textContent.replace(/\s*[▾▴]\s*$/, ""); }); }); }
function render(){ cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (route === "money" && !moneyOpen){ $("v-money").hidden = true; return; } (R[route] || renderHome)(); tidyToggles(); hydrateFiles(); growAll(); jarGold(); }); }
/* Writing feels like Notes: every box grows with the words, nothing scrolls inside a small window. */
function grow(t){ if (t.dataset.wr || t.classList.contains("padt") || !t.offsetParent) return; t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px"; }
function growAll(){ document.querySelectorAll("textarea").forEach(grow); }
document.addEventListener("input", e => { if (e.target.tagName === "TEXTAREA") grow(e.target); });
document.addEventListener("focusin", e => { if (e.target.tagName === "TEXTAREA") grow(e.target); });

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
