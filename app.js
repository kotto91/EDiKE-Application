"use strict";
/* Ε.Δι.Κ.Ε. – εφαρμογή ενημέρωσης επαγγελματιών υγείας (PWA) */

const TOPICS = {
  ortho: "Ορθογηριατρική φροντίδα",
  rehab: "Αποκατάσταση",
  risk: "Διάγνωση & κίνδυνος",
  pain: "Αναλγησία"
};

const store = (() => {
  const mem = {};
  return {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return k in mem ? mem[k] : d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { mem[k] = v; } }
  };
})();

function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(c));
  }
  return e;
}

const safeUrl = u => (typeof u === "string" && /^https:\/\//.test(u)) ? u : "#";
const fmtDate = (iso, opts) => new Intl.DateTimeFormat("el-GR", opts || { day: "numeric", month: "long", year: "numeric" }).format(new Date(iso + "T12:00:00"));

const state = {
  data: null,
  tab: store.get("tab", "news"),
  query: "",
  topic: "",
  favs: store.get("favs", []),
  seen: store.get("seen", null),
  fresh: { news: [], articles: [], events: [] }
};

/* ---------- φόρτωση δεδομένων ---------- */
async function load() {
  try {
    const r = await fetch("data/content.json", { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    state.data = await r.json();
    store.set("cache", state.data);
  } catch (e) {
    state.data = store.get("cache", null);
    if (!state.data) { $view().replaceChildren(h("p", { class: "empty" }, "Δεν ήταν δυνατή η φόρτωση του περιεχομένου. Ελέγξτε τη σύνδεσή σας.")); return; }
    toast("Εκτός σύνδεσης – εμφανίζεται το τελευταίο αποθηκευμένο περιεχόμενο.");
  }
  const excluded = new Set(state.data.excludedPmids || []);
  state.data.articles = (state.data.articles || []).filter(a => !excluded.has(a.id));
  computeFresh();
  render();
  notifyNew();
}

const $view = () => document.getElementById("view");

function computeFresh() {
  const ids = {
    news: state.data.news.map(x => x.id),
    articles: state.data.articles.map(x => x.id),
    events: state.data.events.map(x => x.id)
  };
  if (!state.seen) { // πρώτη εκκίνηση: δεν επισημαίνουμε τίποτα ως «νέο»
    state.seen = ids; store.set("seen", ids);
    return;
  }
  for (const k of Object.keys(ids)) state.fresh[k] = ids[k].filter(i => !(state.seen[k] || []).includes(i));
}

function markSeen(tab) {
  if (!state.fresh[tab] || !state.fresh[tab].length) return;
  state.seen[tab] = (state.seen[tab] || []).concat(state.fresh[tab]);
  store.set("seen", state.seen);
}

/* ---------- αγαπημένα ---------- */
const favKey = (type, id) => type + ":" + id;
const isFav = k => state.favs.includes(k);
function toggleFav(k) {
  state.favs = isFav(k) ? state.favs.filter(x => x !== k) : state.favs.concat(k);
  store.set("favs", state.favs);
  render();
}
const favBtn = (type, id) => h("button", {
  class: "btn fav" + (isFav(favKey(type, id)) ? " on" : ""),
  "aria-pressed": String(isFav(favKey(type, id))),
  onclick: () => toggleFav(favKey(type, id))
}, isFav(favKey(type, id)) ? "★ Αποθηκεύτηκε" : "☆ Αποθήκευση");

/* ---------- APA ---------- */
function apa(a) {
  const au = a.authors;
  let names;
  if (au.length === 1) names = au[0];
  else if (au.length <= 20) names = au.slice(0, -1).join(", ") + ", & " + au[au.length - 1];
  else names = au.slice(0, 19).join(", ") + ", … " + au[au.length - 1];
  const vol = a.volume ? a.volume + (a.issue ? "(" + a.issue + ")" : "") : "";
  const title = /[.?!]$/.test(a.title) ? a.title : a.title + ".";
  return `${names} (${a.year}). ${title} ${a.journal}${vol ? ", " + vol : ""}${a.pages ? ", " + a.pages : ""}. https://doi.org/${a.doi}`;
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast("Η αναφορά APA αντιγράφηκε."); }
  catch (e) { toast("Η αντιγραφή δεν ήταν δυνατή."); }
}

/* ---------- ημερολόγιο (.ics) ---------- */
function downloadIcs(ev) {
  const d = ev.date.replace(/-/g, "");
  const next = new Date(ev.date + "T12:00:00"); next.setDate(next.getDate() + 1);
  const d2 = next.toISOString().slice(0, 10).replace(/-/g, "");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//EDIKE//App//EL", "BEGIN:VEVENT",
    "UID:" + ev.id + "@ffngr.eu", "DTSTAMP:" + new Date().toISOString().replace(/[-:]|\.\d{3}/g, ""),
    "DTSTART;VALUE=DATE:" + d, "DTEND;VALUE=DATE:" + d2,
    "SUMMARY:" + ev.title.replace(/[,;]/g, " "), "URL:" + ev.link, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const a = h("a", { href: URL.createObjectURL(new Blob([ics], { type: "text/calendar" })), download: ev.id + ".ics" });
  document.body.append(a); a.click(); a.remove();
}

/* ---------- προβολές ---------- */
function newsCard(n) {
  const isNew = state.fresh.news.includes(n.id) && state.tab === "news";
  return h("article", { class: "card" },
    h("div", { class: "meta" }, isNew && h("span", { class: "badge" }, "ΝΕΟ"), fmtDate(n.date)),
    h("h3", null, n.title),
    n.excerpt && h("p", { class: "gist" }, n.excerpt),
    h("div", { class: "row" },
      h("a", { class: "btn primary", href: safeUrl(n.link), target: "_blank", rel: "noopener" }, "Ανάγνωση στο ffngr.eu ↗"),
      favBtn("n", n.id)));
}

function articleCard(a) {
  const isNew = state.fresh.articles.includes(a.id) && state.tab === "articles";
  const who = a.authors.length > 3 ? a.authors.slice(0, 3).join(", ") + " et al." : a.authors.join(", ");
  return h("article", { class: "card" },
    h("div", { class: "meta" },
      isNew && h("span", { class: "badge" }, "ΝΕΟ"),
      a.topic && TOPICS[a.topic] && h("span", { class: "tag" }, TOPICS[a.topic]),
      fmtDate(a.date, { month: "short", year: "numeric" })),
    h("h3", null, a.title),
    h("div", { class: "meta" }, who + " · " + a.journal),
    (a.gist || a.abstract) && h("p", { class: "gist" }, a.gist || a.abstract),
    h("div", { class: "row" },
      h("a", { class: "btn primary", href: "https://doi.org/" + encodeURI(a.doi), target: "_blank", rel: "noopener" }, "DOI ↗"),
      h("a", { class: "btn", href: "https://pubmed.ncbi.nlm.nih.gov/" + encodeURIComponent(a.id) + "/", target: "_blank", rel: "noopener" }, "PubMed ↗"),
      h("button", { class: "btn", onclick: () => copyText(apa(a)) }, "Αναφορά APA"),
      favBtn("a", a.id)));
}

function eventCard(e) {
  return h("article", { class: "card" },
    h("div", { class: "meta" }, h("span", { class: "tag" }, e.group), fmtDate(e.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })),
    h("h3", null, e.title),
    h("div", { class: "row" },
      h("a", { class: "btn primary", href: safeUrl(e.link), target: "_blank", rel: "noopener" }, "Λεπτομέρειες ↗"),
      h("button", { class: "btn", onclick: () => downloadIcs(e) }, "＋ Ημερολόγιο"),
      favBtn("e", e.id)));
}

const attribution = () => h("p", { class: "note" },
  "Τα άρθρα προέρχονται από το PubMed (NCBI). Οι συνοπτικές περιγραφές είναι ενημερωτικές και δεν υποκαθιστούν την ανάγνωση της πηγής ή την κλινική κρίση.");

function viewNews() {
  const list = state.data.news.slice().sort((a, b) => b.date.localeCompare(a.date));
  return [h("h2", null, "Τελευταία νέα του Δικτύου"), ...list.map(newsCard)];
}

function viewArticles() {
  const q = state.query.trim().toLowerCase();
  let list = state.data.articles.slice().sort((a, b) => b.date.localeCompare(a.date));
  if (state.topic) list = list.filter(a => a.topic === state.topic);
  if (q) list = list.filter(a => (a.title + " " + a.journal + " " + a.authors.join(" ") + " " + (a.gist || "")).toLowerCase().includes(q));
  const search = h("input", { type: "search", placeholder: "Αναζήτηση άρθρων…", value: state.query, "aria-label": "Αναζήτηση άρθρων" });
  search.addEventListener("input", () => {
    state.query = search.value;
    const pos = search.selectionStart;
    render(); const s = document.querySelector("input[type=search]"); if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  });
  const chips = h("div", { class: "chips" },
    h("button", { class: "chip" + (state.topic ? "" : " on"), onclick: () => { state.topic = ""; render(); } }, "Όλα"),
    ...Object.entries(TOPICS).map(([k, v]) => h("button", { class: "chip" + (state.topic === k ? " on" : ""), onclick: () => { state.topic = k; render(); } }, v)));
  return [h("h2", null, "Νέα επιστημονικά άρθρα"), search, chips,
    list.length ? list.map(articleCard) : h("p", { class: "empty" }, "Δεν βρέθηκαν άρθρα."),
    attribution()];
}

function viewEvents() {
  const today = new Date().toISOString().slice(0, 10);
  const list = state.data.events.filter(e => e.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  if (!list.length) return [h("h2", null, "Εκδηλώσεις & webinars"), h("p", { class: "empty" }, "Δεν υπάρχουν προγραμματισμένες εκδηλώσεις αυτή τη στιγμή.")];
  const out = [h("h2", null, "Εκδηλώσεις & webinars")];
  let cur = "";
  for (const e of list) {
    const m = fmtDate(e.date, { month: "long", year: "numeric" });
    if (m !== cur) { cur = m; out.push(h("div", { class: "month" }, m)); }
    out.push(eventCard(e));
  }
  out.push(h("p", { class: "note" }, "Οι ημερομηνίες προέρχονται από το πρόγραμμα των ομάδων στο ffngr.eu. Η ώρα και ο σύνδεσμος συμμετοχής ανακοινώνονται από το Δίκτυο."));
  return out;
}

/* ---------- εργαλεία ---------- */
// 4AT: Bellelli et al. / MacLullich – www.the4at.com (CC BY 4.0). Η διατύπωση στα ελληνικά είναι ανεπίσημη.
const FOURAT = [
  { k: "alert", t: "1. Επαγρύπνηση", o: [["Φυσιολογική (πλήρως ξύπνιος, όχι ανήσυχος)", 0], ["Ήπια υπνηλία <10 δευτ. μετά το ξύπνημα, μετά φυσιολογική", 0], ["Σαφώς μη φυσιολογική", 4]] },
  { k: "amt4", t: "2. AMT4 (ηλικία, ημερομηνία γέννησης, τόπος, έτος)", o: [["Κανένα λάθος", 0], ["1 λάθος", 1], ["2 ή περισσότερα λάθη / δεν εξετάζεται", 2]] },
  { k: "att", t: "3. Προσοχή: μήνες του έτους ανάποδα", o: [["Λέει ≥7 μήνες σωστά", 0], ["Ξεκινά αλλά λέει <7 μήνες / αρνείται", 1], ["Δεν εξετάζεται (κακουχία, υπνηλία, ανησυχία)", 2]] },
  { k: "acute", t: "4. Οξεία αλλαγή ή διακυμαινόμενη πορεία (τις τελευταίες 2 εβδομάδες και ακόμη εμφανής τις τελευταίες 24 ώρες)", o: [["Όχι", 0], ["Ναι", 4]] }
];
const fat = {};
function fourAtView() {
  const done = FOURAT.every(q => fat[q.k] !== undefined);
  const score = FOURAT.reduce((s, q) => s + (fat[q.k] || 0), 0);
  const box = h("div", null,
    h("p", { class: "note" }, "Εργαλείο υποστήριξης, όχι διάγνωση. Δεν αποθηκεύεται καμία απάντηση. Ανεπίσημη διατύπωση στα ελληνικά του 4AT (the4at.com, CC BY 4.0)· ελέγξτε την επίσημη μετάφραση."),
    ...FOURAT.map(q => h("fieldset", { class: "q" }, h("legend", null, q.t),
      ...q.o.map(([label, pts], i) => h("label", { class: "opt" },
        h("input", { type: "radio", name: "f-" + q.k, checked: fat[q.k] === pts && fat["i" + q.k] === i, onchange: () => { fat[q.k] = pts; fat["i" + q.k] = i; render(); } }),
        label)))));
  if (done) {
    const cls = score >= 4 ? "high" : score === 0 ? "low" : "";
    const msg = score >= 4 ? "Σκορ " + score + ": πιθανό παραλήρημα (± γνωστική έκπτωση). Απαιτείται κλινική αξιολόγηση."
      : score >= 1 ? "Σκορ " + score + ": πιθανή γνωστική έκπτωση. Διερευνήστε περαιτέρω."
      : "Σκορ 0: παραλήρημα ή σοβαρή γνωστική έκπτωση λιγότερο πιθανά (το παραλήρημα δεν αποκλείεται αν η πληροφορία του στοιχείου 4 είναι ελλιπής).";
    box.append(h("div", { class: "result " + cls }, msg));
  }
  box.append(h("div", { class: "row" }, h("button", { class: "btn", onclick: () => { for (const k of Object.keys(fat)) delete fat[k]; render(); } }, "Καθαρισμός")));
  return box;
}
function toolCard(t) {
  return h("article", { class: "card" },
    h("h3", null, t.name), h("p", { class: "gist" }, t.desc),
    t.interactive === "4at" && fourAtView(),
    h("div", { class: "row" },
      h("a", { class: "btn primary", href: safeUrl(t.link), target: "_blank", rel: "noopener" }, "Επίσημη πηγή ↗"),
      favBtn("t", t.id)));
}
function viewTools() {
  return [h("h2", null, "Ψηφιακά εργαλεία & κλίμακες αξιολόγησης"), ...(state.data.tools || []).map(toolCard),
    h("p", { class: "note" }, "Οι σύνδεσμοι οδηγούν στις επίσημες πηγές. Ελέγξτε τους όρους χρήσης κάθε εργαλείου πριν από κλινική εφαρμογή.")];
}

function viewSaved() {
  const d = state.data;
  const items = [];
  for (const k of state.favs) {
    const [t, id] = [k.slice(0, k.indexOf(":")), k.slice(k.indexOf(":") + 1)];
    if (t === "n") { const x = d.news.find(i => i.id === id); if (x) items.push(newsCard(x)); }
    if (t === "a") { const x = d.articles.find(i => i.id === id); if (x) items.push(articleCard(x)); }
    if (t === "e") { const x = d.events.find(i => i.id === id); if (x) items.push(eventCard(x)); }
    if (t === "t") { const x = (d.tools || []).find(i => i.id === id); if (x) items.push(toolCard(x)); }
  }
  return [h("h2", null, "Αποθηκευμένα"),
    items.length ? items : h("p", { class: "empty" }, "Πατήστε «☆ Αποθήκευση» σε νέα, άρθρα ή εκδηλώσεις για να τα βρείτε εδώ.")];
}

function render() {
  if (!state.data) return;
  const views = { news: viewNews, articles: viewArticles, events: viewEvents, tools: viewTools, saved: viewSaved };
  if (!views[state.tab]) state.tab = "news";
  const keepSearch = document.activeElement && document.activeElement.type === "search";
  $view().replaceChildren(...views[state.tab]().flat());
  document.querySelectorAll(".tabs button").forEach(b => {
    const on = b.dataset.tab === state.tab;
    b.setAttribute("aria-selected", String(on));
    const dot = b.querySelector(".dot");
    if (dot) dot.hidden = on || !(state.fresh[b.dataset.tab] || []).length;
  });
  const anyFresh = ["news", "articles", "events"].some(k => state.tab !== k && (state.fresh[k] || []).length);
  document.querySelector("#menuBtn .dot").hidden = !anyFresh;
  updateBell();
  if (keepSearch) { const s = document.querySelector("input[type=search]"); if (s) s.focus(); }
}

function setTab(t) {
  const prev = state.tab;
  state.tab = t; store.set("tab", t);
  closeMenu();
  render();
  markSeen(t);
  window.scrollTo(0, 0);
  if (location.hash !== "#" + t) { try { history.replaceState(null, "", "#" + t); } catch (e) { /* ignore */ } }
}

/* ---------- ειδοποιήσεις ---------- */
function notifSupported() { try { return "Notification" in window; } catch (e) { return false; } }
function updateBell() {
  const b = document.getElementById("bell");
  const on = notifSupported() && Notification.permission === "granted" && store.get("notif", false);
  b.classList.toggle("on", on);
  b.title = on ? "Οι ειδοποιήσεις είναι ενεργές (πατήστε για απενεργοποίηση)" : "Ενεργοποίηση ειδοποιήσεων";
  b.setAttribute("aria-pressed", String(on));
}
async function toggleNotifications() {
  if (!notifSupported()) return toast("Ο browser σας δεν υποστηρίζει ειδοποιήσεις.");
  if (store.get("notif", false)) { store.set("notif", false); updateBell(); return toast("Οι ειδοποιήσεις απενεργοποιήθηκαν."); }
  let p = Notification.permission;
  try { if (p !== "granted") p = await Notification.requestPermission(); } catch (e) { p = "denied"; }
  if (p === "granted") { store.set("notif", true); toast("Θα ειδοποιείστε όταν υπάρχουν νέα όταν ανοίγετε την εφαρμογή."); }
  else toast("Δεν δόθηκε άδεια ειδοποιήσεων.");
  updateBell();
}
async function notifyNew() {
  try {
    if (!notifSupported() || Notification.permission !== "granted" || !store.get("notif", false)) return;
    const f = state.fresh;
    const parts = [];
    if (f.news.length) parts.push(f.news.length + " νέα");
    if (f.articles.length) parts.push(f.articles.length + " άρθρα");
    if (f.events.length) parts.push(f.events.length + " εκδηλώσεις");
    if (!parts.length) return;
    const opts = { body: parts.join(", "), icon: "icon-192.png", tag: "edike-new" };
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg) reg.showNotification("Ε.Δι.Κ.Ε. – Νέο περιεχόμενο", opts);
    else new Notification("Ε.Δι.Κ.Ε. – Νέο περιεχόμενο", opts);
  } catch (e) { /* ignore */ }
}

/* ---------- βοηθητικά ---------- */
let toastTimer;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

document.querySelectorAll(".tabs button").forEach(b => b.addEventListener("click", () => setTab(b.dataset.tab)));
/* αναδιπλούμενο μενού πάνω αριστερά */
function closeMenu() { document.getElementById("menu").hidden = true; document.getElementById("menuBtn").setAttribute("aria-expanded", "false"); }
function toggleMenu() {
  const m = document.getElementById("menu");
  m.hidden = !m.hidden;
  document.getElementById("menuBtn").setAttribute("aria-expanded", String(!m.hidden));
}
document.getElementById("menuBtn").addEventListener("click", e => { e.stopPropagation(); toggleMenu(); });
document.addEventListener("click", e => { if (!e.target.closest("#menu")) closeMenu(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenu(); });
document.getElementById("bell").addEventListener("click", toggleNotifications);
window.addEventListener("hashchange", () => { const t = location.hash.slice(1); if (["news", "articles", "events", "tools", "saved"].includes(t) && t !== state.tab) setTab(t); });
{ const t = location.hash.slice(1); if (["news", "articles", "events", "tools", "saved"].includes(t)) state.tab = t; }

if ("serviceWorker" in navigator) { try { navigator.serviceWorker.register("sw.js").catch(() => {}); } catch (e) { /* ignore */ } }

{ // λογότυπο: εμφανίζεται μόλις υπάρχει το αρχείο logo.jpg, αλλιώς μένει το κείμενο
  const logo = document.getElementById("logo");
  const show = () => { logo.hidden = false; document.getElementById("wm").hidden = true; };
  if (logo.complete && logo.naturalWidth) show(); else logo.addEventListener("load", show);
}

load().then(() => markSeen(state.tab));
