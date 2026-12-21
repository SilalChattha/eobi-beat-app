/**
 * The office PC helper: a small program on a PC (ideally on the EOBI network) that runs Lead Finder searches
 * on Google Maps and live CBA checks for the app. It signs in with a token made in Settings and polls for work.
 *
 * Jobs are pausable and resumable anywhere: the helper reports after every step (a search tile, a business
 * page, a CBA lookup) with its checkpoint and new results, and every report's answer tells it whether the
 * officer wants it to carry on, pause or stop.
 */
import crypto from "crypto";
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";

const { helpers, finderJobs: jobs, finderResults: results, cbaChecks: checks } = schema;
export const HELPER_VERSION = "1.2";
/** a helper that hasn't been heard from for this long is offline; its running job can be picked up by another */
export const ONLINE_MS = 90_000;

const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

export async function createHelper(userId: number, name: string) {
  const token = "bh_" + crypto.randomBytes(24).toString("base64url");
  const [h] = await db.insert(helpers).values({ userId, name: name.trim().slice(0, 60) || "Office PC", tokenHash: hash(token) }).returning();
  return { helper: h, token };
}

/** The helper making this request (from its Bearer token), marked as seen. */
export async function authHelper(req: Request, seen: { cbaReachable?: boolean; busy?: string; version?: string } = {}) {
  const t = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!t) return null;
  const [h] = await db.select().from(helpers).where(and(eq(helpers.tokenHash, hash(t)), isNull(helpers.revokedAt)));
  if (!h) return null;
  await db.update(helpers).set({
    lastSeenAt: new Date(),
    ...(seen.cbaReachable !== undefined ? { cbaReachable: seen.cbaReachable } : {}),
    ...(seen.busy !== undefined ? { busy: seen.busy.slice(0, 120) } : {}),
    ...(seen.version ? { version: seen.version.slice(0, 20) } : {}),
  }).where(eq(helpers.id, h.id));
  return h;
}

/** Helper versions that know building searches ("1.1" and later). */
export const canLocateVersion = (v?: string | null) => { const [a, b] = String(v ?? "0").split(".").map(Number); return a > 1 || (a === 1 && (b ?? 0) >= 1); };

export const isOnline = (h: { lastSeenAt: Date | null; revokedAt?: Date | null }) =>
  !h.revokedAt && !!h.lastSeenAt && Date.now() - new Date(h.lastSeenAt).getTime() < ONLINE_MS;

export async function helperStatus() {
  const all = await db.select({ id: helpers.id, name: helpers.name, lastSeenAt: helpers.lastSeenAt, cbaReachable: helpers.cbaReachable, busy: helpers.busy,
    revokedAt: helpers.revokedAt, userId: helpers.userId, version: helpers.version, owner: schema.users.name })
    .from(helpers).innerJoin(schema.users, eq(schema.users.id, helpers.userId)).where(isNull(helpers.revokedAt)).orderBy(desc(helpers.lastSeenAt));
  const online = all.filter(isOnline);
  return { all, online, onlineCount: online.length, cbaOnline: online.some((h) => h.cbaReachable) };
}

/**
 * Next piece of work for a helper: a waiting CBA check first (quick), then a search the officer wants
 * running (new, resumed, or abandoned by a helper that went offline), then searches waiting on CBA.
 */
export async function nextWork(helperId: number, cbaReachable: boolean, checksOnly = false) {
  if (cbaReachable) {
    const [c] = await db.update(checks).set({ status: "running", helperId })
      .where(eq(checks.id, sql`(select id from cba_checks where status = 'queued' or (status = 'running' and helper_id = ${helperId}) order by id limit 1)`))
      .returning();
    if (c) return { type: "check" as const, check: { id: c.id, name: c.name, address: c.address } };
  }
  if (checksOnly) return { type: "idle" as const };
  const stale = new Date(Date.now() - ONLINE_MS * 2);
  // building searches (Near me) need helper 1.1+; an older one would run them as an empty Lead Finder search
  const [me] = await db.select({ version: helpers.version }).from(helpers).where(eq(helpers.id, helperId));
  const canLocate = canLocateVersion(me?.version);
  const [j] = await db.select().from(jobs).where(and(eq(jobs.wanted, "run"), canLocate ? sql`true` : sql`coalesce(${jobs.params}->>'kind', '') <> 'locate'`, or(
    eq(jobs.status, "queued"),
    and(eq(jobs.status, "running"), or(eq(jobs.helperId, helperId), isNull(jobs.heartbeatAt), lt(jobs.heartbeatAt, stale))),
    cbaReachable ? and(eq(jobs.status, "done"), eq(jobs.cbaPending, true)) : sql`false`,
  ))).orderBy(asc(jobs.createdAt)).limit(1);
  if (!j) return { type: "idle" as const };
  const resumed = j.status !== "queued";
  await db.update(jobs).set({ status: "running", helperId, heartbeatAt: new Date(), message: "", updatedAt: new Date() }).where(eq(jobs.id, j.id));
  const places = await db.select({ placeId: results.placeId, sector: results.sector, data: results.data, rejected: results.rejected })
    .from(results).where(eq(results.jobId, j.id));
  return {
    type: "job" as const,
    job: { id: j.id, label: j.label, params: j.params, checkpoint: j.checkpoint, resumed,
      // a finished search that only needs CBA: say so, so the helper skips straight to it
      cbaOnly: j.status === "done" && j.cbaPending,
      places: Object.fromEntries(places.map((p) => [p.placeId, { ...p.data, place_id: p.placeId, sector: p.sector, rejected: p.rejected }])) },
  };
}

type Place = Record<string, unknown> & { place_id: string; name?: string; sector?: string; rejected?: string; cba?: { status?: string }; priority?: string };

/** Save what a helper reports for a job; answer with what the officer wants now (run / pause / stop). */
export async function reportJob(helperId: number, jobId: number, r: {
  progress?: Record<string, unknown>; checkpoint?: Record<string, unknown>; log?: string[]; places?: Place[]; status?: string; message?: string; cbaPending?: boolean;
}) {
  const [j] = await db.select().from(jobs).where(eq(jobs.id, jobId));
  if (!j) return { control: "stop", gone: true };
  if (r.places?.length) {
    for (const p of r.places.slice(0, 500)) {
      const { place_id, sector, rejected, ...data } = p;
      const row = {
        name: String(p.name ?? "").slice(0, 300), sector: String(sector ?? ""), data, rejected: String(rejected ?? ""),
        cbaStatus: String(p.cba?.status ?? ""), priority: String(p.priority ?? ""), updatedAt: new Date(),
      };
      await db.insert(results).values({ jobId, placeId: String(place_id), ...row })
        .onConflictDoUpdate({ target: [results.jobId, results.placeId], set: row });
    }
  }
  if (j.params.kind === "locate" && r.places?.length) {
    const { applyLocated } = await import("./geo");
    await applyLocated(r.places as { key?: string; office?: number; coords?: [number, number] | null; found?: boolean }[]);
  }
  const log = r.log?.length ? [...(j.log ?? []), ...r.log.map((l) => String(l).slice(0, 300))].slice(-300) : j.log;
  const finished = r.status && ["done", "paused", "stopped", "error"].includes(r.status);
  await db.update(jobs).set({
    heartbeatAt: new Date(), updatedAt: new Date(), log,
    ...(r.progress ? { progress: r.progress } : {}),
    ...(r.checkpoint ? { checkpoint: r.checkpoint } : {}),
    ...(r.cbaPending !== undefined ? { cbaPending: r.cbaPending } : {}),
    ...(finished ? { status: r.status!, message: String(r.message ?? "").slice(0, 300), helperId: null } : {}),
  }).where(and(eq(jobs.id, jobId), or(eq(jobs.helperId, helperId), isNull(jobs.helperId))));
  return { control: j.wanted, pendingChecks: await pendingChecks() };
}

export async function pendingChecks() {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(checks).where(eq(checks.status, "queued"));
  return Number(n);
}

export async function finishCheck(helperId: number, id: number, status: "done" | "error", result: object) {
  await db.update(checks).set({ status, result: result as Record<string, unknown>, doneAt: new Date() })
    .where(and(eq(checks.id, id), eq(checks.helperId, helperId)));
}

export async function jobsByIds(ids: number[]) {
  return ids.length ? db.select().from(jobs).where(inArray(jobs.id, ids)) : [];
}
