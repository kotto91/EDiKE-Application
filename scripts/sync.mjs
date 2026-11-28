// Ενημερώνει το data/content.json από το ffngr.eu (WordPress REST API) και το PubMed (NCBI E-utilities).
// Χρήση: node scripts/sync.mjs   (Node 18+)
import { readFile, writeFile } from "node:fs/promises";

const FILE = new URL("../data/content.json", import.meta.url);
const SITE = "https://ffngr.eu";
const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const QUERY = '("fragility fracture"[tiab] OR "hip fracture"[tiab] OR orthogeriatric*[tiab] OR "osteoporotic fracture"[tiab]) AND (care[tiab] OR rehabilitation[tiab] OR prevention[tiab] OR nursing[tiab]) AND english[lang]';
const MAX_ARTICLES = 60;

const get = async url => { const r = await fetch(url, { headers: { "User-Agent": "edike-app-sync" } }); if (!r.ok) throw new Error(url + " → " + r.status); return r.json(); };
const strip = s => s.replace(/<[^>]+>/g, "").replace(/&hellip;|\[…\]|\[&hellip;\]/g, "…").replace(/&#8211;/g, "–").replace(/&#8217;/g, "’").replace(/&amp;/g, "&").trim();

const data = JSON.parse(await readFile(FILE, "utf8"));

/* --- Νέα --- */
try {
  const posts = await get(`${SITE}/wp-json/wp/v2/posts?per_page=20&_fields=id,date,link,title,excerpt`);
  const byId = new Map(data.news.map(n => [n.id, n]));
  for (const p of posts) {
    byId.set(String(p.id), { id: String(p.id), date: p.date.slice(0, 10), title: strip(p.title.rendered), excerpt: strip(p.excerpt.rendered), link: p.link });
  }
  data.news = [...byId.values()].sort((a, b) => b.date.localeCompare(a.date));
} catch (e) { console.warn("Νέα: παραλείφθηκαν –", e.message); }

/* --- Άρθρα PubMed --- */
try {
  const s = await get(`${EUTILS}/esearch.fcgi?db=pubmed&retmode=json&retmax=40&sort=pub_date&datetype=edat&reldate=45&term=${encodeURIComponent(QUERY)}`);
  const excluded = new Set(data.excludedPmids || []);
  const known = new Set(data.articles.map(a => a.id));
  const ids = s.esearchresult.idlist.filter(i => !known.has(i) && !excluded.has(i));
  if (ids.length) {
    const sum = await get(`${EUTILS}/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(",")}`);
    for (const id of ids) {
      const r = sum.result[id]; if (!r) continue;
      const doi = (r.articleids.find(x => x.idtype === "doi") || {}).value;
      if (!doi) continue; // χωρίς DOI δεν μπορούμε να δώσουμε πλήρη αναφορά APA
      const authors = r.authors.filter(a => a.authtype === "Author").map(a => {
        const parts = a.name.split(" "); const ini = parts.pop();
        return parts.join(" ") + ", " + ini.split("").join(". ") + ".";
      });
      const date = (r.epubdate || r.sortpubdate || r.pubdate || "").replace(/\//g, "-").slice(0, 10);
      data.articles.push({
        id, date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10),
        year: (r.pubdate.match(/\d{4}/) || [""])[0],
        title: r.title, authors, journal: r.fulljournalname || r.source,
        volume: r.volume || "", issue: r.issue || "", pages: r.pages || "", doi,
        topic: guessTopic(r.title), auto: true
      });
    }
  }
  data.articles.sort((a, b) => b.date.localeCompare(a.date));
  data.articles = data.articles.slice(0, MAX_ARTICLES);
} catch (e) { console.warn("PubMed: παραλείφθηκε –", e.message); }

function guessTopic(t) {
  t = t.toLowerCase();
  if (/rehabilit|physiotherap|mobili|exercise/.test(t)) return "rehab";
  if (/analges|nerve block|pain|opioid/.test(t)) return "pain";
  if (/risk|predict|screen|diagnos|osteopor|dxa|frax/.test(t)) return "risk";
  return "ortho";
}

data.updatedAt = new Date().toISOString();
await writeFile(FILE, JSON.stringify(data, null, 2) + "\n");
console.log(`OK: ${data.news.length} νέα, ${data.articles.length} άρθρα, ${data.events.length} εκδηλώσεις`);
