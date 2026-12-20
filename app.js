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
  tool: null,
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
async function copyText(t, msg) {
  try { await navigator.clipboard.writeText(t); toast(msg || "Η αναφορά APA αντιγράφηκε."); }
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

/* ---------- προβολές (εμφάνιση τύπου feed) ---------- */
const decoder = document.createElement("textarea");
const clean = x => { if (!x) return x; decoder.innerHTML = String(x).replace(/</g, "&lt;"); return decoder.value; };

function act(icon, label, o = {}) {
  const attrs = { class: "act" + (o.on ? " on" : "") + (o.cls ? " " + o.cls : "") };
  if (o.href) { attrs.href = o.href; attrs.target = "_blank"; attrs.rel = "noopener"; }
  if (o.fn) attrs.onclick = o.fn;
  if (o.pressed != null) attrs["aria-pressed"] = String(o.pressed);
  return h(o.href ? "a" : "button", attrs, h("span", { class: "ai", "aria-hidden": "true" }, icon), h("span", null, label));
}
const favAct = (type, id) => {
  const k = favKey(type, id), on = isFav(k);
  return act(on ? "★" : "☆", on ? "Αποθηκεύτηκε" : "Αποθήκευση", { on, pressed: on, fn: () => toggleFav(k) });
};
function shareAct(title, url, short) {
  return act("↗", short ? "" : "Κοινοποίηση", { cls: short ? "icononly" : "", fn: () => {
    if (navigator.share) navigator.share({ title, url }).catch(() => {});
    else copyText(url, "Ο σύνδεσμος αντιγράφηκε.");
  } });
}
function clampText(t) {
  const p = h("p", { class: "body" }, clean(t));
  if (String(t).length <= 170) return p;
  p.classList.add("clamp");
  const b = h("button", { class: "more", onclick: () => { p.classList.remove("clamp"); b.remove(); } }, "…περισσότερα");
  return h("div", null, p, b);
}
const preview = (href, title, sub) => h("a", { class: "preview", href, target: "_blank", rel: "noopener" },
  h("div", { class: "rib", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i"), h("i")),
  h("div", { class: "pi" }, h("div", { class: "pt2" }, title), h("div", { class: "pd" }, sub)));
function post(o) {
  return h("article", { class: "card post" },
    h("header", { class: "ph" }, o.avatar,
      h("div", { class: "who" },
        h("div", { class: "name" }, o.name),
        o.sub && h("div", { class: "psub" }, o.sub),
        h("div", { class: "when" }, o.isNew && h("span", { class: "badge" }, "ΝΕΟ"), o.when, " · 🌐"))),
    o.title && h("h3", { class: "pt" }, clean(o.title)),
    o.body && (o.full ? h("p", { class: "body" }, clean(o.body)) : clampText(o.body)),
    o.tags && h("div", { class: "tags" }, ...o.tags.map(t => h("span", { class: "tag" }, t))),
    o.extra,
    o.preview,
    h("footer", { class: "bar" }, ...o.actions));
}
const NET = "Ελληνικό Δίκτυο Καταγμάτων Ευθραυστότητας";
const orgAvatar = () => h("img", { class: "av", src: "icon-192.png", width: 48, height: 48, alt: "" });
const COLORS = ["#3F7078", "#EB712C", "#0F5DAD", "#6BB0A8", "#b5651d"];
const hue = s => COLORS[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

function newsCard(n) {
  const isNew = state.fresh.news.includes(n.id) && state.tab === "news";
  return post({
    avatar: orgAvatar(), name: "Ε.Δι.Κ.Ε.", sub: NET, isNew, when: fmtDate(n.date),
    title: n.title, body: n.excerpt,
    preview: preview(safeUrl(n.link), "Ανάγνωση ολόκληρης της είδησης", "ffngr.eu"),
    actions: [favAct("n", n.id), act("📖", "Ανάγνωση", { href: safeUrl(n.link) }), shareAct(clean(n.title), safeUrl(n.link))]
  });
}

function articleCard(a) {
  const isNew = state.fresh.articles.includes(a.id) && state.tab === "articles";
  const who = a.authors.length > 3 ? a.authors.slice(0, 3).join(", ") + " et al." : a.authors.join(", ");
  const doi = "https://doi.org/" + encodeURI(a.doi);
  return post({
    avatar: h("div", { class: "av txt", style: "background:" + hue(a.journal), "aria-hidden": "true" }, (a.journal || "?").replace(/^The\s+/i, "").charAt(0).toUpperCase()),
    name: a.journal, sub: who, isNew, when: fmtDate(a.date, { month: "short", year: "numeric" }),
    title: a.title, body: a.gist || a.abstract,
    tags: a.topic && TOPICS[a.topic] ? [TOPICS[a.topic]] : null,
    preview: preview(doi, "Δείτε το άρθρο (DOI)", "doi.org/" + a.doi),
    actions: [favAct("a", a.id),
      act("🔗", "PubMed", { href: "https://pubmed.ncbi.nlm.nih.gov/" + encodeURIComponent(a.id) + "/" }),
      act("❝", "APA", { fn: () => copyText(apa(a)) }),
      shareAct(a.title, doi, true)]
  });
}

function eventCard(e) {
  const d = new Date(e.date + "T12:00:00");
  const link = safeUrl(e.link);
  return post({
    avatar: h("div", { class: "av date", "aria-hidden": "true" }, h("small", null, new Intl.DateTimeFormat("el-GR", { month: "short" }).format(d).replace(".", "")), h("b", null, String(d.getDate()))),
    name: e.group, sub: fmtDate(e.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" }), when: "Εκδήλωση",
    title: e.title,
    preview: preview(link, "Λεπτομέρειες εκδήλωσης", "ffngr.eu"),
    actions: [favAct("e", e.id), act("＋", "Ημερολόγιο", { fn: () => downloadIcs(e) }), shareAct(e.title, link)]
  });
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
const TOOLS = [
  { id: "t-4at", name: "4AT", sub: "Παραλήρημα", icon: "🧠", color: "#3F7078",
    title: "4AT – Διαλογή για παραλήρημα",
    desc: "Γρήγορη διαλογή για παραλήρημα και γνωστική έκπτωση, με διαδραστικό υπολογισμό σκορ.",
    points: ["Τέσσερα στοιχεία: επαγρύπνηση, AMT4, προσοχή (μήνες ανάποδα) και οξεία αλλαγή ή διακυμαινόμενη πορεία.",
      "Σκορ 4 και άνω: πιθανό παραλήρημα. Σκορ 1–3: πιθανή γνωστική έκπτωση. Σκορ 0: λιγότερο πιθανά.",
      "Δεν αποθηκεύεται καμία απάντηση."],
    interactive: "4at", link: "https://www.the4at.com/", linkLabel: "Επίσημη πηγή (the4at.com)" },
  { id: "t-frax", name: "FRAX", sub: "Κίνδυνος κατάγματος", icon: "🦴", color: "#EB712C",
    title: "FRAX – Εκτίμηση κινδύνου κατάγματος",
    desc: "Υπολογίζει την πιθανότητα μείζονος οστεοπορωτικού κατάγματος και κατάγματος ισχίου στα επόμενα 10 έτη, από κλινικούς παράγοντες κινδύνου και, προαιρετικά, την οστική πυκνότητα.",
    points: ["Υπάρχει μοντέλο βασισμένο στην επιδημιολογία της Ελλάδας: επιλέξτε τη χώρα Ελλάδα στον υπολογιστή.",
      "Το αποτέλεσμα συμπληρώνει την κλινική κρίση και δεν υποκαθιστά την ιατρική αξιολόγηση."],
    link: "https://frax.shef.ac.uk/FRAX/", linkLabel: "Υπολογιστής FRAX (Πανεπιστήμιο Sheffield)" },
  { id: "t-cfs", name: "Clinical Frailty Scale", sub: "Ευθραυστότητα", icon: "🚶", color: "#0F5DAD",
    title: "Clinical Frailty Scale (CFS)",
    desc: "Κλίμακα εννέα βαθμίδων για τη συνολική εκτίμηση της ευθραυστότητας ηλικιωμένου, από 1 (πολύ λειτουργικός) έως 9 (τελικό στάδιο).",
    points: ["Βασίζεται στην κλινική κρίση και δεν είναι ερωτηματολόγιο.",
      "Δεν σχεδιάστηκε για αναπηρία που οφείλεται σε πρόβλημα ενός μόνο συστήματος.",
      "Η κλίμακα έχει πνευματικά δικαιώματα (Dalhousie University). Οι περιγραφές των βαθμίδων δεν αναπαράγονται εδώ· δείτε την επίσημη σελίδα, όπου εξηγούνται και οι όροι χρήσης."],
    link: "https://www.dal.ca/sites/gmr/our-tools/clinical-frailty-scale.html", linkLabel: "Επίσημη σελίδα (Dalhousie University)" },
  { id: "t-toolkit", name: "FFN Clinical Toolkit", sub: "Οδηγός φροντίδας", icon: "🧰", color: "#6BB0A8",
    title: "FFN Clinical Toolkit",
    desc: "Οδηγός του Fragility Fracture Network (2020) που υποστηρίζει την εφαρμογή των κλινικών πυλώνων της Global Call to Action για τα κατάγματα ευθραυστότητας.",
    points: ["Ο πρώτος κλινικός πυλώνας αφορά την πολυεπιστημονική συν-διαχείριση της οξείας φάσης του κατάγματος.",
      "Διατίθεται δωρεάν στα αγγλικά, ενώ υπάρχουν και μεταφράσεις σε άλλες γλώσσες."],
    link: "https://fragilityfracturenetwork.org/resources_list/clinical-toolkit/", linkLabel: "Σελίδα του Clinical Toolkit",
    link2: "https://www.fragilityfracturenetwork.org/wp-content/uploads/2020/10/FFNClinicalToolkit_English_v1_web.pdf", link2Label: "Πλήρες κείμενο (PDF, αγγλικά)" },
  { id: "t-mna", name: "Διατροφική διαλογή", sub: "MNA-SF", icon: "🥗", color: "#F0AE4F",
    title: "Διατροφική διαλογή – Mini Nutritional Assessment Short Form (MNA-SF)",
    desc: "Σύντομο εργαλείο διαλογής με έξι ερωτήσεις, για τον κίνδυνο υποσιτισμού σε ηλικιωμένους άνω των 65 ετών.",
    points: ["Βαθμολογία: 12–14 φυσιολογική θρεπτική κατάσταση, 8–11 κίνδυνος υποσιτισμού, 0–7 υποσιτισμός.",
      "Σε περίπτωση κινδύνου συνεχίζεται η πληρέστερη αξιολόγηση, για παράδειγμα με το πλήρες MNA των 18 στοιχείων.",
      "Το έντυπο έχει πνευματικά δικαιώματα (Nestlé) και οι ερωτήσεις δεν αναπαράγονται εδώ· χρησιμοποιήστε το επίσημο έντυπο."],
    link: "https://www.mna-elderly.com/", linkLabel: "Επίσημη σελίδα MNA (mna-elderly.com)" }
];
const toolById = id => TOOLS.find(t => t.id === id);
const toolAvatar = t => h("div", { class: "av txt", style: "background:" + t.color, "aria-hidden": "true" }, t.icon);
const hostOf = u => { try { return new URL(u).hostname; } catch (e) { return ""; } };

function toolTile(t) {
  return h("button", { class: "tile", onclick: () => { location.hash = "#tools/" + t.id; } },
    h("span", { class: "ti", style: "background:" + t.color, "aria-hidden": "true" }, t.icon),
    h("span", { class: "tn" }, t.name),
    h("span", { class: "ts" }, t.sub));
}
function toolPage(t) {
  const links = [preview(safeUrl(t.link), t.linkLabel, hostOf(t.link))];
  if (t.link2) links.push(preview(safeUrl(t.link2), t.link2Label, hostOf(t.link2)));
  return post({
    avatar: toolAvatar(t), name: t.name, sub: t.sub, when: "Εργαλείο για επαγγελματίες υγείας",
    title: t.title, body: t.desc, full: true,
    extra: h("div", { class: "tool-in" },
      h("ul", { class: "pts" }, ...t.points.map(p => h("li", null, p))),
      t.interactive === "4at" && fourAtView()),
    preview: h("div", null, ...links),
    actions: [favAct("t", t.id), act("↗", "Άνοιγμα", { href: safeUrl(t.link) }), shareAct(t.title, safeUrl(t.link))]
  });
}
function toolSummary(t) {
  return post({
    avatar: toolAvatar(t), name: t.name, sub: t.sub, when: "Εργαλείο",
    title: t.title, body: t.desc,
    actions: [favAct("t", t.id), act("📂", "Άνοιγμα εργαλείου", { fn: () => { state.tab = "tools"; location.hash = "#tools/" + t.id; } })]
  });
}
function viewTools() {
  const t = state.tool && toolById(state.tool);
  if (t) return [
    h("button", { class: "back", onclick: () => { location.hash = "#tools"; } }, "← Όλα τα εργαλεία"),
    toolPage(t),
    h("p", { class: "note" }, "Οι σύνδεσμοι οδηγούν στις επίσημες πηγές. Ελέγξτε τους όρους χρήσης κάθε εργαλείου πριν από κλινική εφαρμογή.")];
  return [h("h2", null, "Ψηφιακά εργαλεία & κλίμακες αξιολόγησης"),
    h("div", { class: "tgrid" }, ...TOOLS.map(toolTile)),
    h("p", { class: "note" }, "Πατήστε ένα τετράγωνο για να ανοίξει η σελίδα του εργαλείου.")];
}

function viewSaved() {
  const d = state.data;
  const items = [];
  for (const k of state.favs) {
    const [t, id] = [k.slice(0, k.indexOf(":")), k.slice(k.indexOf(":") + 1)];
    if (t === "n") { const x = d.news.find(i => i.id === id); if (x) items.push(newsCard(x)); }
    if (t === "a") { const x = d.articles.find(i => i.id === id); if (x) items.push(articleCard(x)); }
    if (t === "e") { const x = d.events.find(i => i.id === id); if (x) items.push(eventCard(x)); }
    if (t === "t") { const x = toolById(id); if (x) items.push(toolSummary(x)); }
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
  updateBell();
  if (keepSearch) { const s = document.querySelector("input[type=search]"); if (s) s.focus(); }
}

function setTab(t) {
  const prev = state.tab;
  state.tab = t; state.tool = null; store.set("tab", t);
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
document.getElementById("searchPill").addEventListener("click", () => {
  setTab("articles");
  const i = document.querySelector("input[type=search]"); if (i) i.focus();
});
document.getElementById("bell").addEventListener("click", toggleNotifications);
const TABS = ["news", "articles", "events", "tools", "saved"];
function readHash() {
  const [t, sub] = location.hash.slice(1).split("/");
  return TABS.includes(t) ? { t, tool: t === "tools" && toolById(sub) ? sub : null } : null;
}
window.addEventListener("hashchange", () => {
  const r = readHash(); if (!r) return;
  const changed = r.t !== state.tab;
  state.tab = r.t; state.tool = r.tool; store.set("tab", r.t);
  render(); if (changed) markSeen(r.t);
  window.scrollTo(0, 0);
});
{ const r = readHash(); if (r) { state.tab = r.t; state.tool = r.tool; } }

if ("serviceWorker" in navigator) { try { navigator.serviceWorker.register("sw.js").catch(() => {}); } catch (e) { /* ignore */ } }

load().then(() => markSeen(state.tab));
