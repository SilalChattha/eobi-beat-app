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
import { cityCentre, codeIn, parseLocation } from "./olc";

const { leads, places, beats, offices } = schema;

/**
 * How a position was found. A business's own (site, map, finder, code, sheet, address) is never overwritten by
 * its building's: site = GPS while visiting, map = set by hand, finder = Lead Finder, code = Google map code in
 * the address, sheet = coordinates or a Google Maps link in the uploaded sheet, address = its address looked up
 * on Google. building = shares its building's position; lookup = building found by name (approximate).
 */
export const OWN = ["site", "map", "finder", "code", "sheet", "address"] as const;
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
const mode = () => process.env.GEOCODER ?? (process.env.GOOGLE_MAPS_API_KEY ? "google" : "osm");
/** Whether whole addresses can be looked up (Google); without it only buildings are, by name. */
export const canLookUpAddresses = () => mode() === "google" || mode() === "fake";

type Row = { id: number; beatId: number; name: string; location: string; address: string; area: string; extra: Record<string, string> };
type Pt = { lat: number; lng: number };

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

/** A whole address on Google: only answers that point at a building or a street address count, not "Gulberg". */
async function lookUpAddress(r: Row, city: string, ref: Pt): Promise<Pt | null> {
  const addr = r.address.trim();
  const q = /\b(lahore|karachi|islamabad|rawalpindi|pakistan)\b/i.test(addr) ? addr : `${addr}, ${city}`;
  if (mode() === "fake") {
    if (/unknown|street 5/i.test(addr)) return null;
    let h = 0; for (const c of addr) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return { lat: ref.lat - 0.02 + (h % 1000) / 25000, lng: ref.lng - 0.02 + ((h >> 10) % 1000) / 25000 };
  }
  const u = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&components=country:PK&region=pk&key=${process.env.GOOGLE_MAPS_API_KEY}`;
  const res = await fetch(u, { cache: "no-store" });
  const j = (await res.json()) as { status: string; error_message?: string; results?: { geometry: { location: Pt }; types: string[] }[] };
  if (j.status === "REQUEST_DENIED" || j.status === "OVER_QUERY_LIMIT" || j.status === "OVER_DAILY_LIMIT") throw new Error(`Google refused the lookup: ${j.error_message ?? j.status}`);
  const GOOD = ["street_address", "premise", "subpremise", "establishment", "point_of_interest", "plus_code", "shopping_mall", "store", "intersection"];
  const best = (j.results ?? []).find((x) => x.types.some((t) => GOOD.includes(t)) && km(x.geometry.location, ref) < 60);
  return best ? best.geometry.location : null;
}

/** A building by its name (OpenStreetMap), for when whole addresses can't be looked up. */
async function lookUpBuilding(name: string, vicinity: string, city: string, email: string, ref: Pt): Promise<Pt | null> {
  if (mode() === "fake") {
    if (/unknown/i.test(name)) return null;
    let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return { lat: 31.505 + (h % 1000) / 100000 * 3, lng: 74.335 + ((h >> 10) % 1000) / 100000 * 3 };
  }
  const q = [name, vicinity && vicinity !== "Area not known" ? vicinity : "", city, "Pakistan"].filter(Boolean).join(", ");
  const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=pk&q=${encodeURIComponent(q)}${email ? `&email=${encodeURIComponent(email)}` : ""}`;
  const r = await fetch(u, { headers: { "User-Agent": "EOBI-Beat-App/1.0 (field visits planner)", "Accept-Language": "en" }, cache: "no-store" });
  if (!r.ok) throw new Error(`Map lookup failed (${r.status}). Try again in a minute.`);
  const j = (await r.json()) as { lat: string; lon: string; name?: string; display_name: string; category?: string; type?: string }[];
  const want = words(name);
  const ok = j.find((x) => {
    if (["highway", "boundary"].includes(x.category ?? "") || (x.category === "place" && x.type !== "house")) return false;
    const got = words(`${x.name ?? ""} ${x.display_name.split(",")[0]}`);
    return want.length ? want.some((w) => got.includes(w)) && km({ lat: Number(x.lat), lng: Number(x.lon) }, ref) < 60 : false;
  });
  return ok ? { lat: Number(ok.lat), lng: Number(ok.lon) } : null;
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

/** Businesses with no position take their building's, from any business in it that has one of its own. */
async function fillBuildings(officeId: number) {
  const rows = await officeRows(officeId);
  const { key } = namesFor(rows);
  const rank = (g: string) => (OWN as readonly string[]).indexOf(g);
  const anchor = new Map<string, { lat: number; lng: number; r: number }>();
  for (const r of rows) {
    const k = key(r), rk = rank(r.geo);
    if (!k || rk < 0 || r.lat === null) continue;
    const a = anchor.get(k);
    if (!a || rk < a.r) anchor.set(k, { lat: r.lat, lng: r.lng!, r: rk });
  }
  const out: { id: number; lat: number; lng: number; geo: string }[] = [];
  for (const r of rows) {
    if (r.lat !== null) continue;
    const a = anchor.get(key(r));
    if (a) out.push({ id: r.id, lat: a.lat, lng: a.lng, geo: "building" });
  }
  return writeMany(out);
}

const addrKey = (a: string) => `a:${placeKey(a).slice(0, 180)}`;

/**
 * Place what can be placed. Everything that needs no lookup is done at once (sheet coordinates and links,
 * map codes, Lead Finder); then a batch of lookups (whole addresses on Google, or buildings by name on
 * OpenStreetMap); then businesses with no position share their building's. The phone calls again until
 * `left` is 0. Failed lookups are remembered, so nothing is looked up twice (and Google's free allowance lasts).
 */
export async function placeSome(me: Me, max = 60) {
  const done: { sheet: number; code: number; finder: number; address: number; building: number; looked: number; found: number; left: number; error?: string } = { sheet: 0, code: 0, finder: 0, address: 0, building: 0, looked: 0, found: 0, left: 0 };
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
  for (const o of offs) done.building += await fillBuildings(o);

  try {
    // 2. lookups, a batch at a time
    const placedNow = new Set(own.map((o) => o.id));
    const after = await db.select({ id: leads.id }).from(leads).where(and(inArray(leads.beatId, me.beatIds), sql`${leads.lat} is null`));
    const still = new Set(after.map((a) => a.id));
    const todo = rows.filter((r) => still.has(r.id) && !placedNow.has(r.id));
    const known = new Map<string, typeof places.$inferSelect>();
    for (const p of await db.select().from(places).where(inArray(places.officeId, offs.length ? offs : [0]))) known.set(`${p.officeId}|${p.key}`, p);

    if (canLookUpAddresses()) {
      // one lookup per distinct address (a whole floor of a building often shares one)
      const queue = new Map<string, Row[]>();
      for (const r of todo) {
        if (r.address.trim().length < 8) continue;
        const k = `${officeOf.get(r.beatId)}|${addrKey(r.address)}`;
        if (known.has(k)) continue;
        queue.set(k, [...(queue.get(k) ?? []), r]);
      }
      const batch = [...queue.entries()].slice(0, max);
      done.left = queue.size - batch.length;
      const found: { id: number; lat: number; lng: number; geo: string }[] = [];
      for (let i = 0; i < batch.length; i += 8) {
        await Promise.all(batch.slice(i, i + 8).map(async ([k, rs]) => {
          const o = officeOf.get(rs[0].beatId)!;
          const p = await lookUpAddress(rs[0], cities.get(o)!, refs.get(o)!);
          done.looked++;
          await db.insert(places).values({ officeId: o, key: k.split("|")[1], name: rs[0].address.slice(0, 200), query: "address", lat: p?.lat ?? null, lng: p?.lng ?? null, source: p ? "address" : "none" }).onConflictDoNothing();
          if (p) { done.found++; for (const r of rs) found.push({ id: r.id, ...p, geo: "address" }); }
        }));
      }
      done.address += await writeMany(found);
      for (const o of offs) done.building += await fillBuildings(o);
      return done;
    }

    // no address lookups: buildings by name on OpenStreetMap, one a second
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
    const take = queue.slice(0, Math.min(max, 6));
    done.left = queue.length - take.length;
    for (const [k, v] of take) {
      if (done.looked) await sleep(1100);
      const pos = await lookUpBuilding(v.name, v.vicinity, cities.get(v.officeId)!, me.email, refs.get(v.officeId)!);
      done.looked++;
      const key = k.split("|")[1];
      await db.insert(places).values({ officeId: v.officeId, key, name: v.name, query: v.vicinity, lat: pos?.lat ?? null, lng: pos?.lng ?? null, source: pos ? "lookup" : "none" }).onConflictDoNothing();
      if (pos) { done.found++; done.building += await spreadBuilding(v.officeId, key, pos.lat, pos.lng, "lookup"); }
    }
    return done;
  } catch (e) {
    // what was placed so far stays placed; say why the lookups stopped
    const m = (e as Error).message;
    return { ...done, left: 0, error: /fetch failed|ENOTFOUND|ECONN|network/i.test(m) ? "Couldn't reach the map service just now. Try again in a while." : m };
  }
}

/** What Near me lists: every business on my beats, with its position if it has one. */
export async function nearData(me: Me) {
  if (!me.beatIds.length) return { leads: [], left: 0, lookups: canLookUpAddresses() ? "address" : "building" };
  const rows = await db.select({
    id: leads.id, name: leads.name, address: leads.address, location: leads.location, area: leads.area,
    status: leads.status, starred: leads.starred, resolved: sql<boolean>`${leads.resolvedAt} is not null`,
    lat: leads.lat, lng: leads.lng, geo: leads.geo, campaignId: leads.campaignId, beatId: leads.beatId, extra: leads.extra,
  }).from(leads).where(inArray(leads.beatId, me.beatIds));
  // how many a "place them" run could still try: not on the map, and not already looked up without luck
  const unplaced = rows.filter((r) => r.lat === null);
  const offs = [...new Set(await Promise.all([...new Set(me.beatIds)].map(officeOfBeat)))];
  const tried = new Set((await db.select({ key: places.key }).from(places).where(inArray(places.officeId, offs))).map((p) => p.key));
  // placeable straight away (map codes, links, coordinates) + lookups not tried yet
  const ref = cityCentre(await cityOf(offs[0]));
  const instant = new Set(unplaced.filter((r) => ownPosition(r as Row, ref)).map((r) => r.id));
  let left = instant.size;
  if (canLookUpAddresses()) left += unplaced.filter((r) => !instant.has(r.id) && r.address.trim().length >= 8 && !tried.has(addrKey(r.address))).length;
  else {
    const { key } = namesFor((await Promise.all(offs.map(officeRows))).flat());
    left += unplaced.filter((r) => { const k = key(r); return !instant.has(r.id) && k && !tried.has(k); }).length;
  }
  return { leads: rows.map(({ extra: _e, beatId: _b, ...r }) => r), left, lookups: canLookUpAddresses() ? "address" : "building" };
}
