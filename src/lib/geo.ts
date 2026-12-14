import "server-only";
/**
 * Positions for "Near me".
 *
 * Most businesses sit in a handful of buildings, so a position is worked out per building and shared:
 *  - looked up once by the building's name on OpenStreetMap (or Google, if GOOGLE_MAPS_API_KEY is set);
 *  - replaced by a GPS pin when an officer logs an in-person visit to any business in it, or sets it by hand.
 * A business's own pin (site / map / finder) is never overwritten by its building's.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Me } from "./session";
import { loadLeadFor } from "./server";
import { buildingNamer, buildingOf, placeKey, vicinityOf } from "./places";

const { leads, places, beats, offices } = schema;

/** How a position was found; the first three belong to the business itself and are never overwritten. */
export const OWN = ["site", "map", "finder"] as const;
export type Geo = "site" | "map" | "finder" | "building" | "lookup" | "";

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
  return ids.length ? db.select({ id: leads.id, beatId: leads.beatId, location: leads.location, address: leads.address, area: leads.area, geo: leads.geo, lat: leads.lat })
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

// ---------------------------------------------------------------- looking buildings up by name

/** The city an office is in: the last line of its letterhead address ("Lahore"). */
async function cityOf(officeId: number) {
  const [o] = await db.select({ addressLines: offices.addressLines }).from(offices).where(eq(offices.id, officeId));
  const last = (o?.addressLines ?? "").split("\n").map((s) => s.trim()).filter(Boolean).pop() ?? "";
  return /^[A-Za-z .-]{3,30}$/.test(last) ? last : "Lahore";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2 && !/^(the|and|plaza|tower|towers|center|centre|building|heights|mall|complex|arcade|market|trade|road|lahore|block)$/.test(w));

/** One building → a position, or null if the map service doesn't know it well enough. */
async function lookup(name: string, vicinity: string, city: string, email: string): Promise<{ lat: number; lng: number } | null> {
  const mode = process.env.GEOCODER ?? (process.env.GOOGLE_MAPS_API_KEY ? "google" : "osm");
  const q = [name, vicinity && vicinity !== "Area not known" ? vicinity : "", city, "Pakistan"].filter(Boolean).join(", ");
  if (mode === "fake") {
    // tests only: a steady position near Gulberg, from the name
    if (/unknown/i.test(name)) return null;
    let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return { lat: 31.505 + (h % 1000) / 100000 * 3, lng: 74.335 + ((h >> 10) % 1000) / 100000 * 3 };
  }
  if (mode === "google") {
    const u = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&components=country:PK&key=${process.env.GOOGLE_MAPS_API_KEY}`;
    const r = await fetch(u, { cache: "no-store" });
    const j = (await r.json()) as { results?: { geometry: { location: { lat: number; lng: number }; location_type: string }; types: string[] }[] };
    const best = j.results?.find((x) => x.geometry.location_type !== "APPROXIMATE" || x.types.some((t) => ["establishment", "premise", "point_of_interest", "subpremise"].includes(t)));
    return best ? best.geometry.location : null;
  }
  // OpenStreetMap (Nominatim): one request a second, named app, results cached for good in `places`
  const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=pk&q=${encodeURIComponent(q)}${email ? `&email=${encodeURIComponent(email)}` : ""}`;
  const r = await fetch(u, { headers: { "User-Agent": "EOBI-Beat-App/1.0 (field visits planner)", "Accept-Language": "en" }, cache: "no-store" });
  if (!r.ok) throw new Error(`Map lookup failed (${r.status}). Try again in a minute.`);
  const j = (await r.json()) as { lat: string; lon: string; name?: string; display_name: string; category?: string; type?: string }[];
  const want = words(name);
  const ok = j.find((x) => {
    if (["highway", "boundary"].includes(x.category ?? "") || (x.category === "place" && x.type !== "house")) return false;
    const got = words(`${x.name ?? ""} ${x.display_name.split(",")[0]}`);
    return want.length ? want.some((w) => got.includes(w)) : false; // must actually be that building, not the road it's on
  });
  return ok ? { lat: Number(ok.lat), lng: Number(ok.lon) } : null;
}

/**
 * Place what can be placed, a few buildings per call (the phone calls again until nothing is left):
 * Lead Finder positions, buildings already known, then new buildings looked up by name.
 */
export async function locateSome(me: Me, max = 6) {
  if (!me.beatIds.length) return { looked: 0, found: 0, left: 0, placed: 0 };
  const rows = await db.select({ id: leads.id, beatId: leads.beatId, location: leads.location, address: leads.address, area: leads.area, geo: leads.geo })
    .from(leads).where(and(inArray(leads.beatId, me.beatIds), sql`${leads.lat} is null`));
  let placed = 0;
  const namers = new Map<number, ReturnType<typeof namesFor>>();

  // 1. Lead Finder found these on Google Maps: exact
  if (rows.length) {
    const fr = await db.execute<{ lead_id: number; lat: number; lng: number }>(sql`
      select distinct on (lead_id) lead_id, (data->'coords'->>0)::float8 as lat, (data->'coords'->>1)::float8 as lng
      from finder_results where lead_id in (${sql.join(rows.map((r) => sql`${r.id}`), sql`, `)}) and jsonb_typeof(data->'coords') = 'array'`);
    for (const f of fr.rows) {
      await db.update(leads).set({ lat: f.lat, lng: f.lng, geo: "finder", geoAt: new Date(), updatedAt: new Date() }).where(eq(leads.id, f.lead_id));
      placed++;
    }
  }

  // 2. buildings: known ones are shared out; new ones are looked up
  const officeOf = new Map<number, number>();
  for (const b of new Set(rows.map((r) => r.beatId))) officeOf.set(b, await officeOfBeat(b));
  for (const o of new Set(officeOf.values())) namers.set(o, namesFor(await officeRows(o)));
  const byKey = new Map<string, { officeId: number; name: string; vicinity: string; n: number }>();
  for (const r of rows) {
    const name = namers.get(officeOf.get(r.beatId)!)!.name(r);
    if (!name) continue;
    const k = `${officeOf.get(r.beatId)}|${placeKey(name)}`;
    const e = byKey.get(k) ?? { officeId: officeOf.get(r.beatId)!, name, vicinity: vicinityOf(r.area, r.address, r.location), n: 0 };
    e.n++;
    byKey.set(k, e);
  }
  const known = byKey.size ? await db.select().from(places).where(inArray(places.officeId, [...new Set([...byKey.values()].map((v) => v.officeId))])) : [];
  const knownMap = new Map(known.map((p) => [`${p.officeId}|${p.key}`, p]));
  const todo: [string, { officeId: number; name: string; vicinity: string; n: number }][] = [];
  for (const [k, v] of byKey) {
    const p = knownMap.get(k);
    if (!p) { todo.push([k, v]); continue; }
    if (p.lat !== null && p.lng !== null) placed += await spreadBuilding(v.officeId, k.split("|")[1], p.lat, p.lng, p.source === "lookup" ? "lookup" : "building");
  }
  // biggest buildings first: most businesses placed per lookup
  todo.sort((a, b) => b[1].n - a[1].n);
  let looked = 0, found = 0;
  const cities = new Map<number, string>();
  for (const [k, v] of todo.slice(0, max)) {
    if (!cities.has(v.officeId)) cities.set(v.officeId, await cityOf(v.officeId));
    if (looked) await sleep(1100);
    const pos = await lookup(v.name, v.vicinity, cities.get(v.officeId)!, me.email);
    looked++;
    const key = k.split("|")[1];
    await db.insert(places).values({ officeId: v.officeId, key, name: v.name, query: v.vicinity, lat: pos?.lat ?? null, lng: pos?.lng ?? null, source: pos ? "lookup" : "none" })
      .onConflictDoNothing();
    if (pos) { found++; placed += await spreadBuilding(v.officeId, key, pos.lat, pos.lng, "lookup"); }
  }
  return { looked, found, left: Math.max(0, todo.length - looked), placed };
}

/** What Near me lists: every business on my beats, with its position if it has one. */
export async function nearData(me: Me) {
  if (!me.beatIds.length) return { leads: [], left: 0 };
  const rows = await db.select({
    id: leads.id, name: leads.name, address: leads.address, location: leads.location, area: leads.area,
    status: leads.status, starred: leads.starred, resolved: sql<boolean>`${leads.resolvedAt} is not null`,
    lat: leads.lat, lng: leads.lng, geo: leads.geo, campaignId: leads.campaignId,
  }).from(leads).where(inArray(leads.beatId, me.beatIds));
  // buildings not looked up yet, so the screen can offer to find them
  const unplaced = rows.filter((r) => r.lat === null);
  const offices_ = [...new Set(await Promise.all([...new Set(me.beatIds)].map(officeOfBeat)))];
  const all = (await Promise.all(offices_.map(officeRows))).flat();
  const { key: keyOf } = namesFor(all);
  const keys = new Set(unplaced.map(keyOf).filter(Boolean));
  const known = keys.size ? new Set((await db.select({ key: places.key }).from(places).where(inArray(places.officeId, offices_))).map((p) => p.key)) : new Set<string>();
  const left = [...keys].filter((k) => !known.has(k)).length;
  return { leads: rows, left };
}
