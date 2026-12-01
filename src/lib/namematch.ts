/**
 * Business-name matching, ported from the Lead Finder's cba.py so the directory check in the app and the
 * live CBA check on the office PC judge names the same way.
 *
 * score(ours, theirs) is 0–1: every distinctive word of our name must appear in theirs (spelling slips and
 * run-together words allowed); our generic words ("solutions", "hospital") add to it; extra distinctive
 * words on their side lower it. ≥ 0.9 counts as a match, ≥ 0.65 as a possible match.
 */

export const MATCH = 0.9, POSSIBLE = 0.65;

const COMMON = new Set(["pvt", "private", "ltd", "limited", "smc", "inc", "llc", "llp", "co", "the", "and", "of", "pk",
  "pakistan", "lahore", "corp", "company", "plc", "m", "s", "td", "&"]);

// generic words of every Lead Finder sector, plus everyday trade words
const GENERIC_WORDS = [
  "technologies", "technology", "tech", "solutions", "solution", "software", "softwares", "systems", "system", "services", "service",
  "labs", "lab", "global", "international", "it", "digital", "house", "studio", "studios", "networks", "network", "ventures", "venture",
  "apps", "web", "marketing", "cloud", "ai", "io", "media", "innovations", "innovation", "agency", "consultancy", "consultants",
  "consultant", "dynamics", "dynamic", "informatics", "infotech", "group", "bpo", "call", "center", "centre", "communications",
  "communication", "contact", "outsourcing", "connect", "telecom", "teleservices", "support", "dispatch", "dispatchers", "billing",
  "hospital", "medical", "complex", "trust", "teaching", "welfare", "memorial", "foundation", "general", "health", "care", "healthcare",
  "clinic", "clinics", "diagnostic", "diagnostics", "laboratory", "laboratories", "surgical", "maternity", "home", "institute",
  "specialist", "specialists", "polyclinic", "school", "schools", "college", "colleges", "academy", "campus", "branch", "education",
  "educational", "grammar", "public", "high", "secondary", "elementary", "montessori", "junior", "senior", "girls", "boys", "model",
  "learning", "university", "restaurant", "restaurants", "cafe", "hotel", "hotels", "foods", "food", "bakers", "bakery", "sweets",
  "grill", "kitchen", "bbq", "pizza", "burger", "burgers", "lounge", "point", "corner", "inn", "suites", "banquet", "hall", "catering",
  "enterprises", "enterprise", "traders", "trading", "associates", "industries", "industry", "corporation", "holdings", "pharma",
  "pharmaceuticals", "textiles", "textile", "garments", "builders", "developers", "properties", "real", "estate", "travel", "travels",
  "tours", "logistics", "security", "engineering", "engineers", "manufacturing", "store", "stores", "mart", "brothers", "sons",
];

export const stem = (w: string) => (w.length <= 4 ? w : w.endsWith("ies") ? w.replace(/ies$/, "y") : w.replace(/s$/, ""));
const GENERIC = new Set([...GENERIC_WORDS.map(stem), ...GENERIC_WORDS]);

/** Python difflib.SequenceMatcher(...).ratio(), close enough for single words: 2·LCS / (|a| + |b|). */
function ratio(a: string, b: string) {
  const m = a.length, n = b.length;
  if (!m || !n) return 0;
  let prev = new Array(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    const cur = new Array(n + 1).fill(0);
    for (let j = 1; j <= n; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return (2 * prev[n]) / (m + n);
}

export function tokens(name: string) {
  const n = (name || "").toLowerCase().replace(/&/g, " and ").replace(/'/g, "").replace(/[^a-z0-9 ]/g, " ");
  return n.split(/\s+/).filter((w) => w && !COMMON.has(w) && w.length > 1).map(stem);
}

/** "IRG Global - Web & Mobile App … | BPO" → "IRG Global"; drops brackets, "M/S" and legal suffixes. */
export function core(name: string) {
  let n = (name || "").replace(/^\s*m\s*\/\s*s\.?\s*/i, "").split(/\s+[|\-–—]\s+|\s*\|\s*|\s*[,:]\s+(?=[A-Za-z])/)[0];
  n = n.replace(/\(.*?\)|®|™/g, " ");
  return n.replace(/[^A-Za-z0-9 &.']/g, " ").split(/\s+/).filter((w) => w && !COMMON.has(w.toLowerCase().replace(/\./g, ""))).join(" ");
}

export function distinct(name: string) {
  const t = tokens(core(name));
  const d = t.filter((w) => !GENERIC.has(w));
  return d.length ? d : t;
}

const has = (w: string, pool: Set<string>) => pool.has(w) || (w.length >= 5 && [...pool].some((x) => ratio(w, x) >= 0.88));
const runs = (tb: string[]) => {
  const out = new Set<string>();
  for (let i = 0; i < tb.length; i++) for (let j = i + 2; j <= Math.min(tb.length, i + 4); j++) out.add(tb.slice(i, j).join(""));
  return out;
};
const found = (w: string, tb: string[]) => has(w, new Set(tb)) || runs(tb).has(w);

export function score(ours: string, theirs: string) {
  const da = distinct(ours), ta = tokens(core(ours)), tb = tokens(theirs);
  if (!da.length || !tb.length) return 0;
  const cover = da.filter((w) => found(w, tb)).length / da.length;
  if (cover < 1) return Math.round(0.5 * cover * 1000) / 1000;
  const gen = ta.filter((w) => GENERIC.has(w));
  const hit = (w: string) => found(w, tb) || tb.some((x) => Math.min(x.length, w.length) >= 4 && (x.startsWith(w) || w.startsWith(x)));
  const genCover = gen.length ? gen.filter(hit).length / gen.length : 1;
  const db = tb.filter((w) => !GENERIC.has(w));
  const dbb = db.length ? db : tb;
  const daRuns = new Set([...runs(da), ...da]);
  const extra = dbb.filter((w) => !has(w, new Set(da)) && ![...daRuns].some((r) => w.length >= 2 && r.includes(w))).length / dbb.length;
  return Math.round((0.6 + 0.4 * genCover) * (1 - 0.6 * extra) * 1000) / 1000;
}

/** Address overlap 0–1 (share of our address words found in theirs), to pick the right branch. */
export function addrOverlap(ours: string, theirs: string) {
  const stop = new Set(["road", "rd", "block", "lahore", "near", "main", "opp", "street", "no", "plot", "office", "floor", "pakistan",
    "punjab", "54000", "shop", "building", "plaza", "lg", "ug", "gf"]);
  const a = new Set((ours || "").toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => !stop.has(w)) ?? []);
  const b = new Set((theirs || "").toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => !stop.has(w)) ?? []);
  return a.size ? Math.round(([...a].filter((w) => b.has(w)).length / a.size) * 1000) / 1000 : 0;
}

/** Lower-case letters and digits only: what the directory is searched by. */
export const nameKey = (s: string) => (s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Words worth searching the directory with (the distinctive ones, longest first). */
export function searchWords(name: string) {
  const d = distinct(name).filter((w) => w.length >= 3).sort((a, b) => b.length - a.length);
  return (d.length ? d : tokens(core(name))).slice(0, 3);
}
