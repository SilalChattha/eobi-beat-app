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

const BUILDING_WORDS = /\b(heights?|towers?|plaza|cent(?:er|re)|mall|arcade|trade|complex|building|bldg|market|square|chambers?|court|residency|galleria|emporium|mansion|block\s+[a-z]\s+building)\b/i;
const NOT_BUILDING = /\b(road|rd|street|st|boulevard|blvd|avenue|lane|block|sector|phase|town|colony|society|lahore|pakistan|karachi)\b/i;

/** Lower-case letters and digits only, with spelling variants merged, so variants of one name match. */
export function placeKey(s: string) {
  return s.toLowerCase().replace(/\bcentre\b/g, "center").replace(/\bheights\b/g, "height").replace(/\btowers\b/g, "tower").replace(/\bthe\b/g, "").replace(/[^a-z0-9]/g, "");
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, p, c) => p + c.toUpperCase()).replace(/\bMm\b/g, "MM").replace(/\bDha\b/g, "DHA");

/** The building a business is in: the list's own "building" value, else the part of the address that names one. */
export function buildingOf(location: string, address: string): string {
  if (location.trim() && !/^(other|standalone)$/i.test(location.trim())) return location.trim();
  const parts = address.split(/[,\n]/).map((p) => p.trim()).filter(Boolean);
  for (const p of parts) {
    const clean = p.replace(/^(office|suite|shop|store|unit|room|flat)\s*(no\.?|#)?\s*[-#:.]?\s*[A-Z]{0,2}-?\d+[A-Z]?\s*/i, "").replace(/^\d+(st|nd|rd|th)?\s*(floor|flr)\s*/i, "").trim();
    if (/^(near|opp\.?|opposite|behind|beside|next to)\b/i.test(clean)) continue;
    if (clean.length > 3 && BUILDING_WORDS.test(clean) && !(NOT_BUILDING.test(clean) && !/\b(heights?|towers?|plaza|cent(er|re)|mall|arcade|trade|complex)\b/i.test(clean))) {
      return /[a-z]/.test(clean) && /[A-Z]/.test(clean) ? clean : titleCase(clean);
    }
  }
  return "";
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

/** The vicinity: "Block D1 Gulberg III" → "Gulberg III", "DHA Phase 5" stays, else the area value, else read from the address. */
export function vicinityOf(area: string, address: string): string {
  const src = `${area} , ${address}`;
  const g = src.match(/\bgulberg\s*[-.]?\s*(iv|v|iii|ii|i|[1-6])\b/i);
  if (g) return `Gulberg ${ROMAN[g[1]] ?? g[1].toUpperCase()}`;
  const dha = src.match(/\b(?:dha|defence)\b[^,]*?\bphase\s*[-.]?\s*([0-9]{1,2}|[ivx]{1,4})\b/i);
  if (dha) return `DHA Phase ${dha[1].toUpperCase()}`;
  for (const name of KNOWN_AREAS) {
    const re = new RegExp(`\\b${name.replace(/[-\s]+/g, "[-\\s]*")}\\b`, "i");
    if (re.test(src)) return name === "Defence" ? "DHA" : name;
  }
  const a = area.replace(/^block\s+\w+\s+/i, "").trim();
  if (a) return /[a-z]/.test(a) ? a : titleCase(a);
  const parts = address.split(",").map((p) => p.trim()).filter((p) => p && !/^(lahore|pakistan|punjab)\.?$/i.test(p) && !/^\d{5}$/.test(p) && !BUILDING_WORDS.test(p) && !/\b(floor|office|suite|shop)\b/i.test(p));
  const last = parts[parts.length - 1] ?? "";
  return last ? titleCase(last.replace(/^block\s+\w+\s+/i, "")) : "Area not known";
}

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
    const target = roots.find((o) => k.length >= 8 && Math.abs(o.length - k.length) <= 3 && distance(o, k) <= Math.max(2, Math.floor(k.length * 0.15)));
    if (target) parent.set(k, target); else { parent.set(k, k); roots.push(k); }
  }
  const nice = (v: string) => /[a-z]/.test(v) && v.split(/\s+/).every((w) => /^[A-Z0-9(&-]/.test(w) && !/^[A-Z]{2,}[a-z]/.test(w));
  const display = new Map<string, string>();
  for (const root of roots) {
    const variants = keys.filter((x) => parent.get(x) === root).flatMap((x) => [...counts.get(x)!.entries()]).sort((a, b) => b[1] - a[1]);
    const best = variants.find(([v]) => nice(v))?.[0];
    display.set(root, best ?? titleCase(variants[0][0]));
  }
  return (name: string) => { if (!name) return ""; const k = placeKey(name); const root = parent.get(k) ?? k; return display.get(root) ?? name; };
}
