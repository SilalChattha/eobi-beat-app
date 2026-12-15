import "server-only";
/**
 * Positions for "Near me".
 *
 * Most businesses sit in a handful of buildings, so a position is worked out per building and shared:
 *  - looked up once by the building's name in OpenStreetMap's open data (Nominatim, then Photon);
 *  - replaced by a GPS pin when an officer logs an in-person visit to any business in it, or sets it by hand.
 * A business's own pin (site / map / finder) is never overwritten by its building's.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Me } from "./session";
import { loadLeadFor } from "./server";
import { buildingNamer, buildingOf, NO_AREA, placeKey, plotOf, vicinityOf } from "./places";
import { cityCentre, codeIn, parseLocation } from "./olc";
import { isShortLink, positionFromLink } from "./links";

const { leads, places, beats, offices } = schema;

/**
 * How a position was found. A business's own (site, map, finder, code, sheet, address) is never overwritten by
 * its building's: site = GPS while visiting, map = set by hand, finder = Lead Finder, code = a map code (plus code)
 * in the address, sheet = coordinates or a maps link in the uploaded sheet. building = shares its building's
 * position; lookup = building found by name in OpenStreetMap (approximate).
 */
export const OWN = ["site", "map", "finder", "code", "sheet"] as const;
export type Geo = (typeof OWN)[number] | "building" | "lookup" | "";

type Addr = { location: string; address: string };
/**
 * Building names across a whole region, with spellings merged ("Saddique trader center" is Siddique Trade
 * Center), the same way the lists group them. Gives each business its building's name and key.
 */
function namesFor(rows: Addr[]) {
  const namer = buildingNamer(rows.map((r) => buildingOf(r.location, r.address)).filter(Boolean));
  const name = (l: Addr) => { const b = buildingOf(l.location, l.address); return b ? namer(b) : ""; };
  return { name, key: (l: Addr) => { const n = name(l); return n ? placeKey(n) : ""; } };
}

async function officeOfBeat(beatId: number) {
  const [b] = await db.select({ officeId: beats.officeId }).from(beats).where(eq(beats.id, beatId));
  return b.officeId;
}
async function officeBeats(officeId: number) {
  return (await db.select({ id: beats.id }).from(beats).where(eq(beats.officeId, officeId))).map((b) => b.id);
}
async function officeRows(officeId: number) {
  const ids = await officeBeats(officeId);
  return ids.length ? db.select({ id: leads.id, beatId: leads.beatId, location: leads.location, address: leads.address, area: leads.area, geo: leads.geo, lat: leads.lat, lng: leads.lng })
    .from(leads).where(inArray(leads.beatId, ids)) : [];
}

/** Give a building's position to every business in it that has no position of its own. */
async function spreadBuilding(officeId: number, key: string, lat: number | null, lng: number | null, geo: "building" | "lookup" | "") {
  if (!key) return 0;
  const rows = await officeRows(officeId);
  const { key: keyOf } = namesFor(rows);
  const hit = rows.filter((r) => !(OWN as readonly string[]).includes(r.geo) && keyOf(r) === key).map((r) => r.id);
  if (!hit.length) return 0;
  await db.update(leads).set({ lat, lng, geo, geoAt: geo ? new Date() : null, updatedAt: new Date() }).where(inArray(leads.id, hit));
  return hit.length;
}

/**
 * Pin a business where the officer is standing (site) or where they put it (map). Its building takes the
 * same position, so the other businesses in it are placed too.
 */
export async function setLeadPosition(me: Me, leadId: number, p: { lat: number; lng: number }, source: "site" | "map") {
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) throw new Error("That isn't a position.");
  const lead = await loadLeadFor(me, leadId);
  const lat = +p.lat.toFixed(6), lng = +p.lng.toFixed(6);
  await db.update(leads).set({ lat, lng, geo: source, geoAt: new Date(), updatedAt: new Date() }).where(eq(leads.id, leadId));
  const officeId = await officeOfBeat(lead.beatId);
  const names = namesFor(await officeRows(officeId));
  const key = names.key(lead);
  let shared = 0;
  if (key) {
    await db.insert(places).values({ officeId, key, name: names.name(lead), lat, lng, source, checkedAt: new Date() })
      .onConflictDoUpdate({ target: [places.officeId, places.key], set: { lat, lng, source, checkedAt: new Date() } });
    shared = await spreadBuilding(officeId, key, lat, lng, "building");
  }
  // and businesses on the same plot or at the same address that aren't on the map yet
  shared += await fillNeighbours(officeId);
  return { shared };
}

/** "Not here": take a business off the map (and its building, if that's where its position came from). */
export async function clearLeadPosition(me: Me, leadId: number) {
  const lead = await loadLeadFor(me, leadId);
  await db.update(leads).set({ lat: null, lng: null, geo: "", geoAt: null, updatedAt: new Date() }).where(eq(leads.id, leadId));
  const officeId = await officeOfBeat(lead.beatId);
  const key = namesFor(await officeRows(officeId)).key(lead);
  if (key && (lead.geo === "building" || lead.geo === "lookup")) {
    // remember it was wrong so it isn't looked up again; the building's other businesses come off too
    await db.update(places).set({ lat: null, lng: null, source: "none", checkedAt: new Date() }).where(and(eq(places.officeId, officeId), eq(places.key, key)));
    await spreadBuilding(officeId, key, null, null, "");
  }
}

// ---------------------------------------------------------------- placing businesses automatically

/** A place by the name and address a map link carried ("Vogue Towers Lahore, 15-…"), on OpenStreetMap. */
export async function findByName(me: Me, text: string): Promise<Pt | null> {
  const parts = text.split(",").map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  const b = me.beatIds[0];
  const city = b ? await cityOf(await officeOfBeat(b)) : "Lahore";
  const name = parts[0].replace(new RegExp(`\\s+${city}$`, "i"), "");
  return lookUpBuilding(name, parts.slice(1, 3).join(", "), city, me.email, cityCentre(city)).catch(() => null);
}

/** The centre of the city my office is in (to tell a real position from a wrong one). */
export async function myCityCentre(me: Me) {
  const b = me.beatIds[0];
  return cityCentre(b ? await cityOf(await officeOfBeat(b)) : "Lahore");
}

/** The city an office is in: the last line of its letterhead address ("Lahore"). */
async function cityOf(officeId: number) {
  const [o] = await db.select({ addressLines: offices.addressLines }).from(offices).where(eq(offices.id, officeId));
  const last = (o?.addressLines ?? "").split("\n").map((s) => s.trim()).filter(Boolean).pop() ?? "";
  return /^[A-Za-z .-]{3,30}$/.test(last) ? last : "Lahore";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 111 * Math.cos((a.lat * Math.PI) / 180));
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !/^(the|and|plaza|tower|towers|center|centre|building|heights|mall|complex|arcade|market|trade|road|lahore|block)$/.test(w));
/** "fake" only in tests (no network); otherwise OpenStreetMap's open geocoders. */
const fake = () => process.env.GEOCODER === "fake";
type Row = { id: number; beatId: number; name: string; location: string; address: string; area: string; extra: Record<string, string> };
type Pt = { lat: number; lng: number };

/** A short map link in a sheet column (followed later, it needs a network request). */
function shortLinkOf(extra: Record<string, string> | null) {
  for (const v of Object.values(extra ?? {})) { const t = String(v ?? "").trim(); if (isShortLink(t)) return t; }
  return "";
}
const linkKey = (link: string) => `l:${link.replace(/^https?:\/\//i, "").replace(/[?#].*$/, "").slice(0, 180)}`;

/** A position written into the business itself: coordinates / a Google Maps link in a sheet column, or a map code. */
function ownPosition(r: Row, ref: Pt): { p: Pt; geo: "code" | "sheet" } | null {
  const near = (p: Pt | null) => (p && km(p, ref) < 80 ? p : null);
  const ex = Object.entries(r.extra ?? {});
  const num = (re: RegExp) => { const v = ex.find(([k]) => re.test(k.trim()))?.[1]; const n = Number(String(v ?? "").trim()); return v && Number.isFinite(n) ? n : null; };
  const la = num(/^(lat|latitude)$/i), lo = num(/^(lng|lon|long|longitude)$/i);
  if (la !== null && lo !== null) { const p = near({ lat: la, lng: lo }); if (p) return { p, geo: "sheet" }; }
  for (const [, v] of ex) {
    const c = parseLocation(String(v ?? ""));
    if (c) { const p = near({ lat: c[0], lng: c[1] }); if (p) return { p, geo: "sheet" }; }
  }
  for (const t of [r.address, r.location, ...ex.map(([, v]) => String(v ?? ""))]) {
    const p = near(codeIn(t, ref));
    if (p) return { p, geo: "code" };
  }
  return null;
}

/**
 * A building by its name, in OpenStreetMap's open data: Nominatim first, then Photon (better with misspellings
 * and partial names). Only an answer that names that building and lies near the city counts, never just the
 * road or the area it's on. Both are free public services; PHOTON_URL / NOMINATIM_URL can point at your own copy.
 */
let lastNominatim = 0;
async function lookUpBuilding(name: string, vicinity: string, city: string, email: string, ref: Pt): Promise<Pt | null> {
  if (fake()) {
    if (/unknown/i.test(name)) return null;
    let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return { lat: 31.505 + (h % 1000) / 100000 * 3, lng: 74.335 + ((h >> 10) % 1000) / 100000 * 3 };
  }
  const want = words(name);
  if (!want.length) return null;
  const matches = (label: string, p: Pt) => { const got = words(label); return want.some((w) => got.includes(w)) && km(p, ref) < 60; };
  const area = vicinity && vicinity !== "Area not known" ? vicinity : "";
  const ua = { "User-Agent": "EOBI-Beat-App/1.0 (field visits planner)", "Accept-Language": "en" };

  // Nominatim: at most one request a second (its usage policy)
  const wait = lastNominatim + 1100 - Date.now();
  if (wait > 0) await sleep(wait);
  lastNominatim = Date.now();
  const nq = [name, area, city, "Pakistan"].filter(Boolean).join(", ");
  const nb = process.env.NOMINATIM_URL ?? "https://nominatim.openstreetmap.org";
  const r = await fetch(`${nb}/search?format=jsonv2&limit=5&countrycodes=pk&q=${encodeURIComponent(nq)}${email ? `&email=${encodeURIComponent(email)}` : ""}`, { headers: ua, cache: "no-store" });
  if (!r.ok) throw new Error(`The map search answered ${r.status}. Try again in a few minutes.`);
  const j = (await r.json()) as { lat: string; lon: string; name?: string; display_name: string; category?: string; type?: string }[];
  const hit = j.find((x) => !["highway", "boundary"].includes(x.category ?? "") && !(x.category === "place" && x.type !== "house")
    && matches(`${x.name ?? ""} ${x.display_name.split(",")[0]}`, { lat: Number(x.lat), lng: Number(x.lon) }));
  if (hit) return { lat: Number(hit.lat), lng: Number(hit.lon) };

  // Photon: fuzzy search over the same open data, biased to the city
  const pb = process.env.PHOTON_URL ?? "https://photon.komoot.io";
  const pq = [name, area, city].filter(Boolean).join(" ");
  const pr = await fetch(`${pb}/api/?q=${encodeURIComponent(pq)}&limit=5&lang=en&lat=${ref.lat}&lon=${ref.lng}`, { headers: ua, cache: "no-store" });
  if (!pr.ok) return null;
  const pj = (await pr.json()) as { features?: { geometry: { coordinates: [number, number] }; properties: { name?: string; osm_key?: string; type?: string; countrycode?: string } }[] };
  const f = (pj.features ?? []).find((x) => x.properties.countrycode === "PK" && !["highway", "boundary", "place"].includes(x.properties.osm_key ?? "")
    && matches(x.properties.name ?? "", { lat: x.geometry.coordinates[1], lng: x.geometry.coordinates[0] }));
  return f ? { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] } : null;
}

/** Many positions in one statement (2,500 one by one would take minutes). */
async function writeMany(rows: { id: number; lat: number; lng: number; geo: string }[]) {
  for (let i = 0; i < rows.length; i += 400) {
    const part = rows.slice(i, i + 400);
    await db.execute(sql`update leads set lat = v.lat, lng = v.lng, geo = v.geo, geo_at = now(), updated_at = now()
      from (values ${sql.join(part.map((u) => sql`(${u.id}::int, ${u.lat}::float8, ${u.lng}::float8, ${u.geo}::text)`), sql`, `)}) as v(id, lat, lng, geo)
      where leads.id = v.id`);
  }
  return rows.length;
}

/** The address without its office / shop / floor part: two businesses with the same rest are at the same place. */
function siteOf(address: string) {
  const rest = address.split(/[,;\n|]+/).map((x) => x.trim())
    .filter((x) => x && !/\b(office|suite|shop|store|unit|room|flat|floor|flr|basement|mezzanine|ground|lahore|pakistan|punjab)\b|#|^\d+(st|nd|rd|th)?$|^[A-Z]?-?\d+[A-Z]?$/i.test(x));
  const k = placeKey(rest.join(" "));
  // too little left to be sure it's one place ("Gulberg III")
  return rest.length >= 2 && k.length >= 12 ? k : "";
}

/**
 * Triangulate from neighbours, no lookups: a business with no position takes one from a business that has its
 * own position and is in the same building, or on the same plot in the same sector ("65-D1, Gulberg III"), or
 * at the same address once the office/shop/floor is left out. Building first, as the most certain.
 */
async function fillNeighbours(officeId: number) {
  const rows = await officeRows(officeId);
  const { key } = namesFor(rows);
  // most certain first: a business's own position, then one shared from its building, then a building found by name
  const rank = (g: string) => { const i = (OWN as readonly string[]).indexOf(g); return i >= 0 ? i : g === "building" ? 10 : g === "lookup" ? 11 : -1; };
  const plotKey = (r: { address: string; location: string; area: string }) => {
    const p = plotOf(`${r.location}, ${r.address}`);
    const v = vicinityOf(r.area, r.address, r.location);
    return p && v && v !== "Area not known" ? `${p.plot}|${placeKey(v)}` : "";
  };
  const keys = (r: (typeof rows)[number]) => [key(r) && `b:${key(r)}`, plotKey(r) && `p:${plotKey(r)}`, siteOf(r.address) && `s:${siteOf(r.address)}`].filter(Boolean) as string[];
  const anchor = new Map<string, { lat: number; lng: number; r: number }>();
  for (const r of rows) {
    const rk = rank(r.geo);
    if (rk < 0 || r.lat === null) continue;
    for (const k of keys(r)) { const a = anchor.get(k); if (!a || rk < a.r) anchor.set(k, { lat: r.lat, lng: r.lng!, r: rk }); }
  }
  const out: { id: number; lat: number; lng: number; geo: string }[] = [];
  for (const r of rows) {
    if (r.lat !== null) continue;
    const a = keys(r).map((k) => anchor.get(k)).find(Boolean);
    if (a) out.push({ id: r.id, lat: a.lat, lng: a.lng, geo: a.r === 11 ? "lookup" : "building" });
  }
  return writeMany(out);
}

/**
 * Why the rest are still off the map, so the officer knows where one pin does the most: named buildings the
 * map doesn't know (biggest first, with a business to open and pin), and how many have only a street address.
 */
export async function unplacedReport(me: Me) {
  if (!me.beatIds.length) return { buildings: [], plain: 0 };
  const offs = [...new Set(await Promise.all([...new Set(me.beatIds)].map(officeOfBeat)))];
  const rows = (await Promise.all(offs.map(officeRows))).flat();
  const mine = new Set(me.beatIds);
  const { name } = namesFor(rows);
  const by = new Map<string, { name: string; n: number; first: number }>();
  let plain = 0;
  for (const r of rows) {
    if (r.lat !== null || !mine.has(r.beatId)) continue;
    const b = name(r);
    if (!b) { plain++; continue; }
    const e = by.get(b) ?? { name: b, n: 0, first: r.id };
    e.n++;
    by.set(b, e);
  }
  return { buildings: [...by.values()].sort((a, b) => b.n - a.n).slice(0, 30), plain };
}

/**
 * Place what can be placed. Everything that needs no lookup is done at once (sheet coordinates and links,
 * map codes, Lead Finder); businesses with no position share their building's; then a batch of buildings is
 * looked up by name in OpenStreetMap. The phone calls again until `left` is 0. Failed lookups are remembered,
 * so nothing is looked up twice.
 */
export async function placeSome(me: Me, max = 8) {
  const done: { sheet: number; code: number; finder: number; building: number; looked: number; found: number; left: number; error?: string } = { sheet: 0, code: 0, finder: 0, building: 0, looked: 0, found: 0, left: 0 };
  if (!me.beatIds.length) return done;
  const rows = (await db.select({ id: leads.id, beatId: leads.beatId, name: leads.name, location: leads.location, address: leads.address, area: leads.area, extra: leads.extra })
    .from(leads).where(and(inArray(leads.beatId, me.beatIds), sql`${leads.lat} is null`))) as Row[];
  const officeOf = new Map<number, number>();
  for (const b of new Set(rows.map((r) => r.beatId))) officeOf.set(b, await officeOfBeat(b));
  const offs = [...new Set(officeOf.values())];
  const cities = new Map<number, string>(), refs = new Map<number, Pt>();
  for (const o of offs) { const c = await cityOf(o); cities.set(o, c); refs.set(o, cityCentre(c)); }

  // 1. written into the business itself
  const own: { id: number; lat: number; lng: number; geo: string }[] = [];
  for (const r of rows) {
    const f = ownPosition(r, refs.get(officeOf.get(r.beatId)!)!);
    if (f) { own.push({ id: r.id, ...f.p, geo: f.geo }); done[f.geo]++; }
  }
  // Lead Finder read these off Google Maps
  const rest0 = rows.filter((r) => !own.some((o) => o.id === r.id));
  if (rest0.length) {
    for (let i = 0; i < rest0.length; i += 500) {
      const ids = rest0.slice(i, i + 500).map((r) => r.id);
      const fr = await db.execute<{ lead_id: number; lat: number; lng: number }>(sql`
        select distinct on (lead_id) lead_id, (data->'coords'->>0)::float8 as lat, (data->'coords'->>1)::float8 as lng
        from finder_results where lead_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)}) and jsonb_typeof(data->'coords') = 'array'`);
      for (const f of fr.rows) { own.push({ id: f.lead_id, lat: f.lat, lng: f.lng, geo: "finder" }); done.finder++; }
    }
  }
  await writeMany(own);
  for (const o of offs) done.building += await fillNeighbours(o);

  try {
    // short map links in the sheet (maps.app.goo.gl/…): followed to Google Maps for their position, a batch a call
    const known0 = new Set((await db.select({ key: places.key }).from(places).where(inArray(places.officeId, offs.length ? offs : [0]))).map((p) => p.key));
    // also businesses only placed approximately (by their building): a link is the business itself
    const weak = (await db.select({ id: leads.id, beatId: leads.beatId, name: leads.name, location: leads.location, address: leads.address, area: leads.area, extra: leads.extra })
      .from(leads).where(and(inArray(leads.beatId, me.beatIds), sql`${leads.geo} in ('building', 'lookup')`, sql`${leads.extra}::text ~* '(maps\.app\.goo\.gl|goo\.gl/maps|g\.co/kgs)'`))) as Row[];
    for (const w of weak) if (!officeOf.has(w.beatId)) officeOf.set(w.beatId, await officeOfBeat(w.beatId));
    for (const o of new Set(officeOf.values())) if (!refs.has(o)) { const c = await cityOf(o); cities.set(o, c); refs.set(o, cityCentre(c)); }
    const shorts = [...rows.filter((r) => !own.some((o) => o.id === r.id)), ...weak].map((r) => ({ r, link: shortLinkOf(r.extra) })).filter((x) => x.link && !known0.has(linkKey(x.link)));
    if (shorts.length) {
      const batch = shorts.slice(0, 30);
      const got: { id: number; lat: number; lng: number; geo: string }[] = [];
      for (let i = 0; i < batch.length; i += 6) {
        await Promise.all(batch.slice(i, i + 6).map(async ({ r, link }) => {
          const o = officeOf.get(r.beatId)!;
          let p = await positionFromLink(link, refs.get(o)).catch(() => null);
          if (p && km(p, refs.get(o)!) > 80) p = null;
          await db.insert(places).values({ officeId: o, key: linkKey(link), name: link.slice(0, 200), query: "link", lat: p?.lat ?? null, lng: p?.lng ?? null, source: p ? "sheet" : "none" }).onConflictDoNothing();
          if (p) got.push({ id: r.id, ...p, geo: "sheet" });
        }));
      }
      done.sheet += await writeMany(got);
      for (const o of offs) done.building += await fillNeighbours(o);
      done.left = shorts.length - batch.length;
      done.looked += batch.length;
      if (shorts.length > batch.length || got.length) return { ...done, left: Math.max(1, done.left) };
    }

    // 2. lookups, a batch at a time
    const placedNow = new Set(own.map((o) => o.id));
    const after = await db.select({ id: leads.id }).from(leads).where(and(inArray(leads.beatId, me.beatIds), sql`${leads.lat} is null`));
    const still = new Set(after.map((a) => a.id));
    const todo = rows.filter((r) => still.has(r.id) && !placedNow.has(r.id));
    const known = new Map<string, typeof places.$inferSelect>();
    for (const p of await db.select().from(places).where(inArray(places.officeId, offs.length ? offs : [0]))) known.set(`${p.officeId}|${p.key}`, p);

    // buildings by name in OpenStreetMap (Nominatim allows one request a second)
    const namers = new Map<number, ReturnType<typeof namesFor>>();
    for (const o of offs) namers.set(o, namesFor(await officeRows(o)));
    const byKey = new Map<string, { officeId: number; name: string; vicinity: string; n: number }>();
    for (const r of todo) {
      const o = officeOf.get(r.beatId)!;
      const name = namers.get(o)!.name(r);
      if (!name) continue;
      const k = `${o}|${placeKey(name)}`;
      const e = byKey.get(k) ?? { officeId: o, name, vicinity: vicinityOf(r.area, r.address, r.location), n: 0 };
      e.n++;
      byKey.set(k, e);
    }
    const queue: [string, { officeId: number; name: string; vicinity: string; n: number }][] = [];
    for (const [k, v] of byKey) {
      const p = known.get(k);
      if (!p) queue.push([k, v]);
      else if (p.lat !== null && p.lng !== null) done.building += await spreadBuilding(v.officeId, k.split("|")[1], p.lat, p.lng, p.source === "lookup" ? "lookup" : "building");
    }
    queue.sort((a, b) => b[1].n - a[1].n); // biggest buildings first
    const take = queue.slice(0, Math.min(max, 8));
    done.left = queue.length - take.length;
    for (const [k, v] of take) {
      const pos = await lookUpBuilding(v.name, v.vicinity, cities.get(v.officeId)!, me.email, refs.get(v.officeId)!);
      done.looked++;
      const key = k.split("|")[1];
      await db.insert(places).values({ officeId: v.officeId, key, name: v.name, query: v.vicinity, lat: pos?.lat ?? null, lng: pos?.lng ?? null, source: pos ? "lookup" : "none" }).onConflictDoNothing();
      if (pos) { done.found++; done.building += await spreadBuilding(v.officeId, key, pos.lat, pos.lng, "lookup"); }
    }
    if (take.length) for (const o of offs) done.building += await fillNeighbours(o);
    return done;
  } catch (e) {
    // what was placed so far stays placed; say why the lookups stopped
    const m = (e as Error).message;
    return { ...done, left: 0, error: /fetch failed|ENOTFOUND|ECONN|network/i.test(m) ? "Couldn't reach the map service just now. Try again in a while." : m };
  }
}

/** What Near me lists: every business on my beats, with its position if it has one. */
export async function nearData(me: Me) {
  if (!me.beatIds.length) return { leads: [], left: 0, lists: [], report: { buildings: [], plain: 0 } };
  const lists = await db.select({ id: schema.campaigns.id, name: schema.campaigns.name, fieldDefs: schema.campaigns.fieldDefs }).from(schema.campaigns).where(inArray(schema.campaigns.beatId, me.beatIds));
  const rows = await db.select({
    id: leads.id, name: leads.name, address: leads.address, location: leads.location, area: leads.area,
    status: leads.status, starred: leads.starred, resolved: sql<boolean>`${leads.resolvedAt} is not null`,
    lat: leads.lat, lng: leads.lng, geo: leads.geo, campaignId: leads.campaignId, beatId: leads.beatId, extra: leads.extra, nextFollowUp: leads.nextFollowUp, insuredPersons: leads.insuredPersons,
    category: leads.category,
    // how the business has been reached, for Near me's filters
    visited: sql<boolean>`exists (select 1 from activities a where a.lead_id = "leads"."id" and a.kind in ('visit', 'visit_in'))`,
    called: sql<boolean>`exists (select 1 from activities a where a.lead_id = "leads"."id" and a.kind in ('call_out', 'call_in'))`,
    messaged: sql<boolean>`exists (select 1 from activities a where a.lead_id = "leads"."id" and a.kind = 'whatsapp')`,
    lettered: sql<boolean>`exists (select 1 from notices n where n.lead_id = "leads"."id" and not n.voided)`,
    planB: sql<boolean>`exists (select 1 from activities a where a.lead_id = "leads"."id" and a.outcome like '%Plan B%')`,
  }).from(leads).where(inArray(leads.beatId, me.beatIds));
  // how many a "place them" run could still try: not on the map, and not already looked up without luck
  const unplaced = rows.filter((r) => r.lat === null);
  const offs = [...new Set(await Promise.all([...new Set(me.beatIds)].map(officeOfBeat)))];
  const tried = new Set((await db.select({ key: places.key }).from(places).where(inArray(places.officeId, offs))).map((p) => p.key));
  // placeable straight away (map codes, links, coordinates) + lookups not tried yet
  const ref = cityCentre(await cityOf(offs[0]));
  const instant = new Set(unplaced.filter((r) => ownPosition(r as Row, ref)).map((r) => r.id));
  let left = instant.size;
  const shortLeft = new Set(rows.filter((r) => (r.lat === null || r.geo === "building" || r.geo === "lookup") && !instant.has(r.id) && shortLinkOf(r.extra as Record<string, string>) && !tried.has(linkKey(shortLinkOf(r.extra as Record<string, string>)))).map((r) => r.id));
  left += shortLeft.size;
  const { key } = namesFor((await Promise.all(offs.map(officeRows))).flat());
  left += unplaced.filter((r) => { const k = key(r); return !instant.has(r.id) && !shortLeft.has(r.id) && k && !tried.has(k); }).length;
  return { leads: rows.map(({ beatId: _b, ...r }) => r), left, lists, report: unplaced.length ? await unplacedReport(me) : { buildings: [], plain: 0 }, locate: await locateState(me) };
}

// ---------------------------------------------------------------- map links from the original sheet

export type SheetLink = { i: number; link: string; name: string; text: string };

/** A business name as words that identify it: case, punctuation and endings like "(Pvt) Ltd" ignored. */
const nameWords = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/)
  .filter((w) => w && !/^(pvt|private|ltd|limited|llc|co|company|the|and|smc|inc|corp|corporation|enterprises?|m s|ms)$/.test(w));
/** How surely two names are the same business: shared words over the shorter name's words (1 = same). */
function sameName(a: string | string[], b: string | string[]) {
  const A = typeof a === "string" ? nameWords(a) : a, B = typeof b === "string" ? nameWords(b) : b;
  if (!A.length || !B.length) return 0;
  const S = new Set(B);
  const shared = A.filter((w) => S.has(w)).length;
  const short = Math.min(A.length, B.length);
  // a one-word name must match exactly, not just be inside a longer one
  if (short === 1 && A.join(" ") !== B.join(" ") && Math.max(A.length, B.length) > 2) return 0;
  return shared / short;
}

/**
 * Map links read from a list's original sheet (the links behind "open" cells, which the import didn't keep),
 * matched to the businesses already in the app: the same row if its name still matches, else a nearby row
 * (rows added or removed since), else the best name match in the list (nearest row if names repeat).
 * Only the link and its position are written; everything edited since the import stays as it is. A business
 * already pinned on site or by hand keeps its pin. `save: false` only counts, so the officer sees it first.
 */
export async function addSheetLinks(me: Me, campaignId: number, header: string, items: SheetLink[], save: boolean) {
  const [c] = await db.select().from(schema.campaigns).where(eq(schema.campaigns.id, campaignId));
  if (!c || !me.beatIds.includes(c.beatId)) throw new Error("That list isn't on your beats.");
  const rows = await db.select({ id: leads.id, rowIndex: leads.rowIndex, name: leads.name, geo: leads.geo })
    .from(leads).where(eq(leads.campaignId, campaignId));
  const byRow = new Map(rows.map((r) => [r.rowIndex, r]));
  const fieldKey = c.fieldDefs.find((f) => f.label.trim().toLowerCase() === header.trim().toLowerCase())?.key ?? "map_link";

  const out = { rows: items.length, matched: 0, positioned: 0, shortLinks: 0, pinnedAlready: 0, unmatched: 0 };
  const writes: { id: number; link: string; lat: number | null; lng: number | null }[] = [];
  const seen = new Set<number>();
  const words_ = new Map(rows.map((r) => [r.id, nameWords(r.name)]));
  let itw: string[] = [];
  const score = (r: (typeof rows)[number]) => sameName(words_.get(r.id)!, itw);
  const good = (r: (typeof rows)[number] | undefined) => !!r && !seen.has(r.id) && score(r) >= 0.8;
  for (const it of items) {
    if (!it.link) continue;
    itw = nameWords(it.name || it.text);
    let lead = [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5].map((d) => byRow.get(it.i + d)).find((r) => good(r));
    if (!lead) {
      const cands = rows.filter((r) => good(r));
      cands.sort((x, y) => score(y) - score(x) || Math.abs(x.rowIndex - it.i) - Math.abs(y.rowIndex - it.i));
      lead = cands[0];
    }
    if (!lead) { out.unmatched++; continue; }
    seen.add(lead.id);
    out.matched++;
    const p = parseLocation(it.link);
    if (lead.geo === "site" || lead.geo === "map") out.pinnedAlready++;
    else if (p) out.positioned++;
    else if (isShortLink(it.link)) out.shortLinks++;
    writes.push({ id: lead.id, link: it.link, lat: p && lead.geo !== "site" && lead.geo !== "map" ? p[0] : null, lng: p && lead.geo !== "site" && lead.geo !== "map" ? p[1] : null });
  }
  if (save && writes.length) {
    for (let i = 0; i < writes.length; i += 300) {
      const part = writes.slice(i, i + 300);
      await db.execute(sql`update leads set
          extra = leads.extra || jsonb_build_object(${fieldKey}::text, v.link),
          lat = coalesce(v.lat, leads.lat), lng = coalesce(v.lng, leads.lng),
          geo = case when v.lat is not null then 'sheet' else leads.geo end,
          geo_at = case when v.lat is not null then now() else leads.geo_at end,
          updated_at = now()
        from (values ${sql.join(part.map((w) => sql`(${w.id}::int, ${w.link}::text, ${w.lat}::float8, ${w.lng}::float8)`), sql`, `)}) as v(id, link, lat, lng)
        where leads.id = v.id`);
    }
    await fillNeighbours(await officeOfBeat(c.beatId));
  }
  return out;
}

// ---------------------------------------------------------------- buildings found by the office PC helper

/**
 * Buildings to look up on Google Maps through the Lead Finder helper (a browser on the office PC, searching
 * the way a person does): every building with businesses still off the map, or only placed approximately,
 * that the helper hasn't already searched for.
 */
async function buildingsToFind(me: Me) {
  const offs = [...new Set(await Promise.all([...new Set(me.beatIds)].map(officeOfBeat)))];
  const done = new Set((await db.select({ officeId: places.officeId, key: places.key }).from(places)
    .where(and(inArray(places.officeId, offs), inArray(places.source, ["finder", "finder-none", "site", "map"])))).map((p) => `${p.officeId}|${p.key}`));
  const out = new Map<string, { key: string; name: string; vicinity: string; city: string; office: number; n: number }>();
  for (const o of offs) {
    const rows = await officeRows(o);
    const { name, key } = namesFor(rows);
    const city = await cityOf(o);
    for (const r of rows) {
      if (!me.beatIds.includes(r.beatId) || (r.lat !== null && r.geo !== "lookup")) continue;
      const k = key(r);
      if (!k || done.has(`${o}|${k}`)) continue;
      const e = out.get(`${o}|${k}`) ?? { key: k, name: name(r), vicinity: vicinityOf(r.area, r.address, r.location).replace(NO_AREA, ""), city, office: o, n: 0 };
      e.n++;
      out.set(`${o}|${k}`, e);
    }
  }
  return [...out.values()].sort((a, b) => b.n - a.n);
}

/** Send the buildings to the helper as one search (or say the one already going). */
export async function startLocate(me: Me) {
  const jobs = schema.finderJobs;
  const [going] = await db.select({ id: jobs.id }).from(jobs)
    .where(and(eq(jobs.createdBy, me.id), sql`${jobs.params}->>'kind' = 'locate'`, inArray(jobs.status, ["queued", "running", "paused"]), eq(jobs.wanted, "run")));
  if (going) return { id: going.id, count: 0, already: true };
  const items = (await buildingsToFind(me)).slice(0, 1500).map(({ n: _n, ...i }) => i);
  if (!items.length) return { id: 0, count: 0, already: false };
  const c = await myCityCentre(me);
  const [j] = await db.insert(jobs).values({
    createdBy: me.id, label: `Find ${items.length} buildings on Google Maps`,
    params: { kind: "locate", items, center: [c.lat, c.lng], radius: 25000, sectors: [], mode: "locate", cba: false, details: false },
  }).returning({ id: jobs.id });
  return { id: j.id, count: items.length, already: false };
}

export async function stopLocate(me: Me) {
  const jobs = schema.finderJobs;
  await db.update(jobs).set({ wanted: "stop", updatedAt: new Date() })
    .where(and(eq(jobs.createdBy, me.id), sql`${jobs.params}->>'kind' = 'locate'`, inArray(jobs.status, ["queued", "running", "paused"])));
  await db.update(jobs).set({ status: "stopped", message: "Stopped." })
    .where(and(eq(jobs.createdBy, me.id), sql`${jobs.params}->>'kind' = 'locate'`, eq(jobs.status, "queued")));
}

/** What the helper found: the building gets that position, shared with its businesses and their neighbours. */
export async function applyLocated(found: { key?: string; office?: number; coords?: [number, number] | null; found?: boolean }[]) {
  const offices_ = new Set<number>();
  for (const f of found) {
    if (!f.key || !f.office) continue;
    const lat = f.coords?.[0] ?? null, lng = f.coords?.[1] ?? null;
    const ok = f.found && lat !== null && lng !== null;
    await db.insert(places).values({ officeId: f.office, key: f.key, name: "", query: "helper", lat, lng, source: ok ? "finder" : "finder-none", checkedAt: new Date() })
      .onConflictDoUpdate({ target: [places.officeId, places.key], set: ok ? { lat, lng, source: "finder", checkedAt: new Date() } : { checkedAt: new Date() } });
    if (ok) { await spreadBuilding(f.office, f.key, lat, lng, "building"); offices_.add(f.office); }
  }
  for (const o of offices_) await fillNeighbours(o);
}

/** The latest building search I started, for Near me to show. */
export async function locateState(me: Me) {
  const jobs = schema.finderJobs;
  const [j] = await db.select({ id: jobs.id, status: jobs.status, wanted: jobs.wanted, progress: jobs.progress, message: jobs.message, createdAt: jobs.createdAt })
    .from(jobs).where(and(eq(jobs.createdBy, me.id), sql`${jobs.params}->>'kind' = 'locate'`)).orderBy(sql`${jobs.id} desc`).limit(1);
  const { helperStatus, canLocateVersion } = await import("./helper");
  const h = await helperStatus();
  const updated = h.online.some((x) => canLocateVersion(x.version));
  return { job: j ? { id: j.id, status: j.status, wanted: j.wanted, done: j.progress?.done ?? 0, total: j.progress?.total ?? 0, note: j.progress?.note ?? "", message: j.message } : null,
    helperOnline: h.onlineCount > 0, helperNeedsUpdate: h.onlineCount > 0 && !updated, toFind: (await buildingsToFind(me)).length };
}
