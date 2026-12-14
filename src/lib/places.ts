/**
 * Reading places out of free-text Pakistani addresses:
 *   - floor and suite from the office number (913 → 9th floor, suite 13; 1114 → 11th floor, suite 14)
 *     or from words like "Ground Floor", "11th floor", "Basement"; shop codes like "G-4" → ground floor
 *   - the building ("Al-Hafeez Heights" / "Alhafeez Heights" / "AL HAFEEZ HEIGHTS" are one building)
 *   - the vicinity ("Block D1 Gulberg III" → "Gulberg III")
 * Pure functions: used in the browser to group lists.
 */

export type Unit = { floor: number | null; floorLabel: string; suite: string | null; sort: number };

const ORD = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
export function floorLabel(f: number | null): string {
  if (f === null) return "Floor not known";
  if (f < 0) return "Basement / lower ground";
  if (f === 0) return "Ground floor";
  if (f === 0.5) return "Mezzanine / upper ground";
  return `${ORD(f)} floor`;
}

const WORD_FLOOR: [RegExp, number][] = [
  [/\b(basement|lower\s*ground|\bL\.?G\.?\b)/i, -1],
  [/\b(mezzanine|upper\s*ground|\bU\.?G\.?\b)/i, 0.5],
  [/\b(ground\s*floor|\bG\.?F\.?\b)/i, 0],
];

/** `inBuilding`: a bare leading number ("922, Askari Tower") only counts as an office number inside a building. */
export function parseUnit(address: string, inBuilding = true): Unit {
  const a = ` ${address} `;
  let floor: number | null = null;
  const m = a.match(/\b(\d{1,2})\s*(?:st|nd|rd|th)?\s*(?:floor|flr|fl)\b/i);
  if (m) floor = Number(m[1]);
  const m2 = floor === null ? a.match(/\bfloor\s*(?:no\.?|#)?\s*(\d{1,2})\b/i) : null;
  if (m2) floor = Number(m2[1]);
  if (floor === null) for (const [re, f] of WORD_FLOOR) if (re.test(a)) { floor = f; break; }

  // office / suite / shop number, e.g. "Office # 913", "Office-102", "Suite 1114", "Shop G-4", "#1116", "206-207"
  let suite: string | null = null;
  const u = a.match(/(?:office|suite|ste|shop|store|unit|room|flat|apt|apartment|stall)\s*(?:no\.?|number|#)?\s*[-#:.]?\s*([A-Z]{0,2})\s*-?\s*(\d{1,4})/i)
    ?? a.match(/#\s*([A-Z]{0,2})\s*-?\s*(\d{1,4})/i)
    ?? (inBuilding ? a.match(/^\s*([A-Z]{0,2})-?(\d{3,4})\b(?!\s*-?\s*[A-Z]\b)/i) : null);
  if (u) {
    const prefix = (u[1] ?? "").toUpperCase();
    const num = Number(u[2]);
    if (prefix === "G" || prefix === "GF") { floor ??= 0; suite = `G-${num}`; }
    else if (prefix === "LG" || prefix === "B") { floor ??= -1; suite = `${prefix}-${num}`; }
    else if (prefix === "UG" || prefix === "M") { floor ??= 0.5; suite = `${prefix}-${num}`; }
    else if (u[2].length >= 3) {
      // 3–4 digit office numbers carry the floor: 913 → floor 9, 1114 → floor 11
      floor ??= Math.floor(num / 100);
      suite = String(num);
    } else suite = String(num);
  }
  const sort = (floor ?? 999) * 10000 + (suite ? Number(suite.replace(/\D/g, "")) || 0 : 0);
  return { floor, floorLabel: floorLabel(floor), suite, sort };
}

// "… Heights", "… Trade Center", "… Towers": the word that ends a building's name
const KEY = /^(heights?|towers?|plaza|cent(?:er|re)|mall|arcade|complex|building|bldg|chambers?|residency|galleria|emporium|mansion|house|market|square|court|centrum)$/i;
// co-working spaces named without a building word; branches told apart by their plot number
const BRANDS = /\b(co-?ll?abs|kickstart|daftarkhwan|regus|workhall)\b/i;
// words that can't be part of a building's name; reading stops at them
const STOP = /^(floor|flr|fl|office|offices|suite|ste|shop|shops|store|unit|room|flat|apt|no|number|near|opp|opposite|behind|beside|adjacent|main|road|rd|street|st|the|at|in|on|of|and|lower|upper|ground|mezzanine|basement|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|block|plot|lahore|pakistan|gulberg|link|chowk|boulevard|blvd|lg|ug|gf|mm|alam|phase|sector|area|between|above|top)$/i;
const NEAR = /^(near|opp\.?|opposite|behind|beside|adjacent|facing|next)$/i;
const PLUS_CODE = /\b([23456789CFGHJMPQRVWX]{4})\+([23456789CFGHJMPQRVWX]{2,3})\b/i;

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, p, c) => p + c.toUpperCase()).replace(/\bMm\b/g, "MM").replace(/\bDha\b/g, "DHA").replace(/\bPaf\b/g, "PAF").replace(/\bCo-?ll?abs\b/g, "COLABS").replace(/\bGnc\b/g, "GNC");
const tidy = (s: string) => (/[a-z]/.test(s) && /[A-Z]/.test(s) ? s : titleCase(s));

/** Lower-case words with spelling variants merged, so "Al-Hafeez Heights" and "ALHAFEEZ HEIGHT" match. */
function words(name: string) {
  return name.toLowerCase().replace(/\bcentre\b/g, "center").replace(/\bal[-\s]+/g, "al").replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean)
    .map((w) => w.replace(/^(heights|towers|chambers|plazas|malls|centers|buildings)$/, (x) => x.slice(0, -1)));
}
export const placeKey = (s: string) => words(s).join("");

/** A plot address like "50-N Gurumangat Rd" or "58 A2": the plot number with its block letter. Never an office number. */
export function plotOf(text: string): { plot: string; road: string } | null {
  for (const seg of text.split(/[,;\n|()]+/)) {
    if (/\b(office|suite|shop|store|unit|room|flat|floor|flr)\b|#/i.test(seg)) continue;
    // "50-N", "58 A2"; "50N" only when a road follows (else it could be an office like "604C")
    const m = seg.match(/(?:^|\s)(\d{1,3})\s*[-/\s]\s*([A-Z]\d?)(?=\s|$)/i) ?? seg.match(/(?:^|\s)(\d{1,3})([A-Z]\d?)(?=\s+[A-Za-z]+\s+(?:road|rd)\b)/i);
    if (!m || /^(?:st|nd|rd|th)$/i.test(m[2])) continue;
    const road = seg.slice((m.index ?? 0) + m[0].length).match(/^\s+([A-Za-z.' ]+?\s(?:road|rd|street|st|avenue|ave|boulevard|blvd))\b/i);
    return { plot: `${m[1]}-${m[2].toUpperCase()}`, road: road ? tidy(road[1].trim()) : "" };
  }
  return null;
}

/** Find a building name in one piece of text: the words just before a building word. */
function findBuilding(text: string): string {
  const brand = text.match(BRANDS);
  if (brand) {
    const b = tidy(brand[1]).replace(/^Co-?ll?abs$/i, "COLABS");
    // a co-working space inside a named building is grouped with that building ("Daftarkhwan, Vogue Towers")
    const inside = findBuilding(text.replace(BRANDS, " "));
    if (inside && !BRANDS.test(inside)) return inside;
    const plot = plotOf(text);
    if (plot) return `${b} ${plot.plot}`;
    const road = text.match(/\b((?:dr\.?\s+)?[A-Za-z]+(?:\s+[A-Za-z]+){0,2}\s+(?:road|rd))\b/i);
    return road ? `${b}, ${tidy(road[1])}` : b;
  }
  for (const seg of text.split(/[,;\n/|()]+/)) {
    const toks = seg.trim().split(/\s+/).filter(Boolean);
    for (let i = 0; i < toks.length; i++) {
      if (!KEY.test(toks[i].replace(/[.:]$/, ""))) continue;
      const name: string[] = [];
      let j = i - 1;
      while (j >= 0 && name.length < 4 && /^[A-Za-z][A-Za-z'.&-]*$/.test(toks[j]) && !STOP.test(toks[j].replace(/\.$/, ""))) name.unshift(toks[j--]);
      if (!name.length) {
        // "Mall of Lahore", "Centre of Excellence": the building word first
        const after = toks.slice(i + 1);
        if (/^of$/i.test(after[0] ?? "") && /^[A-Z][A-Za-z'.&-]+$/.test(after[1] ?? "") && !(j >= 0 && NEAR.test(toks[j])))
          return tidy([toks[i], "of", ...after.slice(1, 3).filter((w) => /^[A-Z][A-Za-z'.&-]+$/.test(w))].join(" "));
        continue;
      }
      if (j >= 0 && NEAR.test(toks[j])) continue; // "near Siddique Trade Center" is a landmark, not where they are
      if (/^(market|square|court|house)$/i.test(toks[i]) && name.length === 1 && /^(main|new|old|super|liberty)$/i.test(name[0])) continue;
      return tidy([...name, toks[i].replace(/[.:]$/, "")].join(" "));
    }
  }
  return "";
}

/** The building a business is in: from the list's "building" value if it names one, else from the address. */
export function buildingOf(location: string, address: string): string {
  const loc = location.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  if (loc && !/^(other|standalone.*|none|n\/?a|-)$/i.test(loc)) {
    const f = findBuilding(loc);
    if (f) return f;
    // a plain name like "COLABS Gulberg" or "Vogue Towers": short, no numbers, not an area or a floor
    if (/^[A-Za-z][A-Za-z '.&-]{2,40}$/.test(loc) && loc.split(/\s+/).length <= 5 && !loc.split(/\s+/).some((w) => STOP.test(w)) && !isArea(loc)) return tidy(loc);
  }
  return findBuilding(address);
}
const ROMAN: Record<string, string> = { "1": "I", "2": "II", "3": "III", "4": "IV", "5": "V", "6": "VI" };
const KNOWN_AREAS = [
  "Gulberg", "DHA", "Defence", "Model Town", "Johar Town", "Faisal Town", "Garden Town", "Township", "Allama Iqbal Town", "Iqbal Town",
  "Shadman", "Samanabad", "Cantt", "Cavalry Ground", "Walton", "Bahria Town", "Wapda Town", "Valencia", "Mall Road", "Anarkali", "Ichhra",
  "Mozang", "Shah Jamal", "Garhi Shahu", "Liberty", "MM Alam", "Main Boulevard", "Canal View", "Muslim Town", "Sabzazar", "Gulshan-e-Ravi",
  "Ravi Road", "Shahdara", "Baghbanpura", "Shalimar", "Mughalpura", "Harbanspura", "Ferozepur Road", "Raiwind Road", "Thokar Niaz Baig",
  "Manawan", "Walled City", "Taj Pura", "Daroghawala", "Kot Lakhpat", "Green Town", "Chungi Amar Sidhu", "Naqsha Stop", "Barkat Market",
  "Wahdat Road", "Multan Road", "Jail Road", "Davis Road", "Egerton Road", "Queens Road", "Lawrence Road", "Garden Road", "Abbot Road",
];

function isArea(t: string) { return KNOWN_AREAS.some((n) => new RegExp(`^${n.replace(/[-\s]+/g, "[-\\s]*")}$`, "i").test(t.trim())) || /^gulberg\b/i.test(t.trim()); }

/** A value that reads like a place name, not "305-D", "8th floor" or a map code. */
function cleanPlace(t: string) {
  const v = t.replace(/^block\s+\w+\s+/i, "").trim();
  return /^[A-Za-z][A-Za-z .'-]{2,30}$/.test(v) && v.split(/\s+/).length <= 4 && !v.split(/\s+/).some((w) => STOP.test(w) || KEY.test(w)) ? v : "";
}

/** The vicinity: "Block D1 Gulberg III" → "Gulberg III", "DHA Phase 5", a known area, else a clean area value. */
export function vicinityOf(area: string, address: string, location = ""): string {
  const src = `${location} , ${area} , ${address}`;
  const g = src.match(/\bgulberg\s*[-.]?\s*(iv|v|iii|ii|i|[1-6])\b/i);
  if (g) return `Gulberg ${ROMAN[g[1]] ?? g[1].toUpperCase()}`;
  const dha = src.match(/\b(?:dha|defence)\b[^,]*?\bphase\s*[-.]?\s*([0-9]{1,2}|[ivx]{1,4})\b/i);
  if (dha) return `DHA Phase ${dha[1].toUpperCase()}`;
  for (const name of KNOWN_AREAS) {
    const re = new RegExp(`\\b${name.replace(/[-\s]+/g, "[-\\s]*")}\\b`, "i");
    if (re.test(src)) return name === "Defence" ? "DHA" : name;
  }
  const a = cleanPlace(area);
  return a ? tidy(a) : NO_AREA;
}
export const NO_AREA = "Area not known";

function distance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/**
 * Merge spellings of the same building across a list ("Siddique Trade Center", "Saddique trader center",
 * "SIDDIQUE TRADE CENTRE") and pick the most common, best-written name to show.
 */
export function buildingNamer(names: string[]): (name: string) => string {
  const counts = new Map<string, Map<string, number>>();
  for (const n of names) {
    if (!n) continue;
    const k = placeKey(n);
    if (!counts.has(k)) counts.set(k, new Map());
    counts.get(k)!.set(n, (counts.get(k)!.get(n) ?? 0) + 1);
  }
  const total = (k: string) => [...counts.get(k)!.values()].reduce((a, b) => a + b, 0);
  const keys = [...counts.keys()].sort((a, b) => total(b) - total(a));
  const parent = new Map<string, string>();
  const roots: string[] = [];
  for (const k of keys) {
    // join the closest bigger spelling already seen, if it's only a typo away
    const skel = (x: string) => x.replace(/[aeiouy]/g, "").replace(/(.)\1+/g, "$1");
    const target = roots.find((o) => (k.length >= 8 && Math.abs(o.length - k.length) <= 3 && distance(o, k) <= Math.max(2, Math.floor(k.length * 0.15))) || (k.length >= 6 && skel(o) === skel(k)));
    if (target) parent.set(k, target); else { parent.set(k, k); roots.push(k); }
  }
  // "Askari Tower" inside "Askari Corporate Tower": the shorter name is the same building written short
  for (const k of [...roots].sort((a, b) => a.length - b.length)) {
    const kw = new Set(words([...counts.get(k)!.keys()][0]));
    const cands = roots.filter((o) => o !== k && parent.get(o) === o && o.length > k.length && [...kw].every((w) => words([...counts.get(o)!.keys()][0]).includes(w)));
    if (kw.size < 2 && cands.length !== 1) continue;
    const big = roots.find((o) => o !== k && parent.get(o) === o && o.length > k.length && [...kw].every((w) => words([...counts.get(o)!.keys()][0]).includes(w)));
    if (big) for (const [x, r] of parent) if (r === k) parent.set(x, big);
  }
  const live = roots.filter((r) => parent.get(r) === r);
  const nice = (v: string) => /[a-z]/.test(v) && v.split(/\s+/).every((w) => /^[A-Z0-9(&-]/.test(w) && !/^[A-Z]{2,}[a-z]/.test(w));
  const display = new Map<string, string>();
  for (const root of live) {
    const variants = keys.filter((x) => parent.get(x) === root).flatMap((x) => [...counts.get(x)!.entries()]).sort((a, b) => b[1] - a[1]);
    const best = variants.find(([v]) => nice(v))?.[0];
    display.set(root, best ?? titleCase(variants[0][0]));
  }
  return (name: string) => { if (!name) return ""; const k = placeKey(name); const root = parent.get(k) ?? k; return display.get(root) ?? name; };
}

const OLC = "23456789CFGHJMPQRVWX";
/** Metres-ish position of a short Google map code ("G8FX+469") within its city. */
function codePos(addr: string): [number, number] | null {
  const m = addr.toUpperCase().match(PLUS_CODE);
  if (!m) return null;
  const c = (m[1] + m[2]).split("").map((x) => OLC.indexOf(x));
  const res = [0.05, 0.0025, 0.000125];
  let lat = 0, lng = 0;
  for (let i = 0; i < 3 && 2 * i + 1 < c.length; i++) { lat += c[2 * i] * res[i]; lng += c[2 * i + 1] * res[i]; }
  if (c.length === 7) { lat += Math.floor(c[6] / 4) * 0.000025; lng += (c[6] % 4) * 0.00003125; }
  return [lat * 111000, lng * 95000];
}
const near = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export type Place = { building: string; vicinity: string; floor: number | null; suite: string | null; sort: number };

/**
 * Work out building, floor and vicinity for a whole list at once, so spellings merge,
 * a building takes the area most of its businesses give, and map-code-only addresses
 * join the building whose other businesses' map codes are a few metres away.
 */
export function placeList(rows: { id: number; location: string; address: string; area: string }[]): Map<number, Place> {
  const raw = rows.map((r) => buildingOf(r.location, r.address));
  const name = buildingNamer(raw);
  const pos = rows.map((r) => codePos(`${r.address} ${r.location}`));
  const bld = raw.map((b) => name(b));
  // businesses at the same plot ("50-N Gurumangat Rd") share a building, named by whichever of them names it
  const plots = rows.map((r) => plotOf(r.address));
  const byPlot = new Map<string, number[]>();
  // the same plot number on two roads is two places: key by plot + road, and a plot written without its road joins
  // the one road group that has that plot (if there's only one)
  const rk = (r: string) => r.toLowerCase().replace(/\b(road|rd|street|st|avenue|ave|boulevard|blvd|dr)\b|[^a-z]/g, "");
  plots.forEach((pl, i) => { if (pl?.road) { const k = `${pl.plot}|${rk(pl.road)}`; byPlot.set(k, [...(byPlot.get(k) ?? []), i]); } });
  plots.forEach((pl, i) => {
    if (!pl || pl.road) return;
    const withRoad = [...byPlot.keys()].filter((k) => k.startsWith(`${pl.plot}|`));
    const k = withRoad.length === 1 ? withRoad[0] : withRoad.length ? `${pl.plot}|?${i}` : `${pl.plot}|`;
    byPlot.set(k, [...(byPlot.get(k) ?? []), i]);
  });
  for (const [pk, idx] of byPlot) {
    const plot = pk.split("|")[0];
    const unnamed = idx.filter((i) => !bld[i]);
    if (!unnamed.length || idx.length < 2) continue;
    const names = new Map<string, number>();
    idx.forEach((i) => { if (bld[i]) names.set(bld[i], (names.get(bld[i]) ?? 0) + 1); });
    const top = [...names].sort((a, b) => b[1] - a[1])[0];
    // only take a member's building name when most named members agree on it
    const nm = top && top[1] * 2 > [...names.values()].reduce((a, b) => a + b, 0) ? top[0]
      : `${plot}${idx.map((i) => plots[i]!.road).find(Boolean) ? `, ${idx.map((i) => plots[i]!.road).find(Boolean)}` : ""}`;
    unnamed.forEach((i) => { bld[i] = nm; });
  }
  // map-code-only rows: nearest named building within ~45 m
  rows.forEach((_, i) => {
    if (bld[i] || !pos[i]) return;
    let best = "", d = 45;
    rows.forEach((_, j) => { if (bld[j] && pos[j] && near(pos[i]!, pos[j]!) < d) { d = near(pos[i]!, pos[j]!); best = bld[j]; } });
    bld[i] = best;
  });
  const vic = rows.map((r) => vicinityOf(r.area, r.address, r.location));
  // a building's vicinity: the most specific, most common one its businesses give
  const byB = new Map<string, Map<string, number>>();
  bld.forEach((b, i) => { if (!b || vic[i] === NO_AREA) return; if (!byB.has(b)) byB.set(b, new Map()); const m = byB.get(b)!; m.set(vic[i], (m.get(vic[i]) ?? 0) + 1); });
  const bVic = new Map([...byB].map(([b, m]) => {
    const e = [...m].sort((x, y) => y[1] - x[1]);
    const specific = e.find(([v]) => v !== "Gulberg" && e[0][0] === "Gulberg" && v.startsWith("Gulberg"));
    return [b, (specific ?? e[0])[0]];
  }));
  const out = new Map<number, Place>();
  rows.forEach((r, i) => {
    let v = bld[i] ? bVic.get(bld[i]) ?? vic[i] : vic[i];
    if (v === NO_AREA && pos[i]) { // borrow the area of the nearest place we know, within ~400 m
      let d = 400;
      rows.forEach((_, j) => { if (pos[j] && vic[j] !== NO_AREA && near(pos[i]!, pos[j]!) < d) { d = near(pos[i]!, pos[j]!); v = vic[j]; } });
    }
    let u = parseUnit(r.address, !!bld[i]);
    if (u.floor === null && !u.suite && r.location) u = parseUnit(r.location, !!bld[i]);
    out.set(r.id, { building: bld[i], vicinity: v, floor: u.floor, suite: u.suite, sort: u.sort });
  });
  return out;
}
