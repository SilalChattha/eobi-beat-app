"use server";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireMe, canSeeBeat } from "@/lib/session";
import { createHelper, isOnline } from "@/lib/helper";
import { vicinityOf, buildingOf } from "@/lib/places";

const { finderJobs: jobs, finderResults: results, cbaChecks: checks, helpers, leads, campaigns, activities } = schema;
const SECTORS = ["it", "bpo", "health", "education", "hospitality"] as const;

/* ---------------- helpers (office PCs) ---------------- */

export async function addHelperAction(name: string) {
  const me = await requireMe();
  const { helper, token } = await createHelper(me.id, name);
  revalidatePath("/settings");
  return { id: helper.id, name: helper.name, token };
}

export async function removeHelperAction(id: number) {
  const me = await requireMe();
  const [h] = await db.select().from(helpers).where(eq(helpers.id, id));
  if (!h || (h.userId !== me.id && me.role !== "admin")) throw new Error("Not allowed");
  await db.update(helpers).set({ revokedAt: new Date() }).where(eq(helpers.id, id));
  revalidatePath("/settings");
}

/* ---------------- searches ---------------- */

export async function startSearchAction(p: { label: string; center: [number, number]; radius: number; sectors: string[]; mode: string; cba: boolean }) {
  const me = await requireMe();
  const sectors = p.sectors.filter((s) => (SECTORS as readonly string[]).includes(s));
  if (!sectors.length) return { error: "Choose at least one kind of business." };
  const [lat, lng] = p.center.map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { error: "Choose a place on the map." };
  const radius = Math.min(5000, Math.max(100, Math.round(Number(p.radius) || 700)));
  const mode = ["quick", "standard", "thorough"].includes(p.mode) ? p.mode : "standard";
  const [j] = await db.insert(jobs).values({
    createdBy: me.id, label: (p.label || "").trim().slice(0, 80) || `Search ${new Date().toLocaleDateString("en-GB")}`,
    params: { center: [lat, lng], radius, sectors, mode, cba: p.cba !== false, details: true },
  }).returning();
  revalidatePath("/finder");
  return { id: j.id };
}

/** Pause, resume, stop, run the CBA check again, or delete a search. */
export async function controlSearchAction(id: number, what: "pause" | "resume" | "stop" | "recheck" | "delete") {
  const me = await requireMe();
  const [j] = await db.select().from(jobs).where(eq(jobs.id, id));
  if (!j || (j.createdBy !== me.id && me.role !== "admin")) throw new Error("Not allowed");
  const [h] = j.helperId ? await db.select().from(helpers).where(eq(helpers.id, j.helperId)) : [];
  const live = j.status === "running" && !!h && isOnline(h); // a helper is working on it right now
  const set: Partial<typeof jobs.$inferInsert> = { updatedAt: new Date() };
  if (what === "delete") { await db.delete(jobs).where(eq(jobs.id, id)); revalidatePath("/finder"); return; }
  if (what === "pause") Object.assign(set, { wanted: "pause" }, live ? { message: "Pausing after the current step…" } : { status: "paused", helperId: null, message: "Paused" });
  if (what === "stop") Object.assign(set, { wanted: "stop" }, live ? { message: "Stopping after the current step…" } : { status: "stopped", helperId: null, message: "Stopped" });
  if (what === "resume") Object.assign(set, { wanted: "run" }, j.status === "running" ? {} : { status: "queued", message: "" });
  if (what === "recheck") Object.assign(set, { wanted: "run", status: j.status === "running" ? j.status : "done", cbaPending: true, checkpoint: { ...j.checkpoint, recheck_cba: true }, message: "" });
  await db.update(jobs).set(set).where(eq(jobs.id, id));
  revalidatePath(`/finder/${id}`); revalidatePath("/finder");
}

/** Add chosen results to a list as new businesses (skipping ones already added). */
export async function addResultsAction(jobId: number, resultIds: number[], target: { campaignId?: number; newList?: string; beatId?: number }) {
  const me = await requireMe();
  let campaignId = target.campaignId ?? 0;
  let beatId: number;
  if (!campaignId) {
    if (!target.beatId || !canSeeBeat(me, target.beatId)) return { error: "Choose a beat for the new list." };
    const [c] = await db.insert(campaigns).values({ beatId: target.beatId, name: (target.newList || "").trim().slice(0, 80) || "Lead Finder", createdBy: me.id, sourceFile: "Lead Finder" }).returning();
    campaignId = c.id; beatId = c.beatId;
  } else {
    const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
    if (!c || !canSeeBeat(me, c.beatId)) return { error: "Choose one of your lists." };
    beatId = c.beatId;
  }
  const rows = await db.select().from(results).where(and(eq(results.jobId, jobId), inArray(results.id, resultIds.slice(0, 1000)), isNull(results.leadId)));
  let added = 0, skipped = 0;
  for (const r of rows) {
    const d = r.data as Record<string, string | number | undefined> & { coords?: unknown[] };
    // already in this beat under the same name? link it instead of adding twice
    const [dupe] = await db.select({ id: leads.id }).from(leads).where(and(eq(leads.beatId, beatId), sql`lower(${leads.name}) = lower(${r.name})`)).limit(1);
    if (dupe) { await db.update(results).set({ leadId: dupe.id }).where(eq(results.id, r.id)); skipped++; continue; }
    const address = String(d.address ?? "");
    const location = String(d.located_in ?? "") || buildingOf("", address);
    const [l] = await db.insert(leads).values({
      beatId, campaignId, name: r.name, address, location, area: vicinityOf("", address) === "Area not known" ? "" : vicinityOf("", address),
      category: String(d.category ?? ""), phones: String(d.phone ?? ""), updatedBy: me.id,
      // Lead Finder read its position off Google Maps: exact, for Near me
      ...(Array.isArray(d.coords) && d.coords.length === 2 && d.coords.every((x) => Number.isFinite(Number(x)))
        ? { lat: Number(d.coords[0]), lng: Number(d.coords[1]), geo: "finder", geoAt: new Date() } : {}),
      extra: Object.fromEntries(Object.entries({
        Website: d.website, "Google reviews": d.reviews, "Google rating": d.rating, "Plus code": d.plus_code, "CBA check": r.cbaStatus,
        Priority: r.priority, "Google place id": r.placeId,
      }).filter(([, v]) => v !== undefined && v !== "" && v !== null).map(([k, v]) => [k, String(v)])),
    }).returning();
    await db.insert(activities).values({ leadId: l.id, userId: me.id, kind: "note", note: `Found by Lead Finder${r.cbaStatus ? ` · CBA: ${r.cbaStatus}` : ""}` });
    await db.update(results).set({ leadId: l.id }).where(eq(results.id, r.id));
    added++;
  }
  revalidatePath(`/finder/${jobId}`); revalidatePath("/leads");
  return { added, skipped, campaignId };
}

/* ---------------- live CBA checks ---------------- */

export async function requestCbaCheckAction(name: string, address = "", leadId?: number) {
  const me = await requireMe();
  if (name.trim().length < 3) return { error: "Enter at least 3 letters." };
  if (leadId) {
    const [l] = await db.select({ beatId: leads.beatId }).from(leads).where(eq(leads.id, leadId));
    if (!l || !canSeeBeat(me, l.beatId)) return { error: "Not allowed" };
    // one waiting check per business is enough
    const [open] = await db.select({ id: checks.id }).from(checks).where(and(eq(checks.leadId, leadId), inArray(checks.status, ["queued", "running"])));
    if (open) return { id: open.id };
  }
  const [c] = await db.insert(checks).values({ name: name.trim().slice(0, 200), address: address.slice(0, 400), leadId: leadId ?? null, requestedBy: me.id }).returning();
  return { id: c.id };
}

export async function checkStatusAction(ids: number[]) {
  await requireMe();
  if (!ids.length) return [];
  return db.select({ id: checks.id, status: checks.status, result: checks.result, name: checks.name, doneAt: checks.doneAt }).from(checks).where(inArray(checks.id, ids.slice(0, 50)));
}
