import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { isOnline } from "./helper";
import type { JobView } from "./finder";

export async function jobViews(where: ReturnType<typeof eq> | undefined, limit = 50): Promise<JobView[]> {
  const { finderJobs: jobs, finderResults: res, helpers } = schema;
  const rows = await db.select().from(jobs).where(and(where, sql`coalesce(${jobs.params}->>'kind', '') <> 'locate'`)).orderBy(desc(jobs.createdAt)).limit(limit);
  if (!rows.length) return [];
  const counts = await db.select({
    jobId: res.jobId, found: sql<number>`count(*) filter (where ${res.rejected} = '')::int`,
    leads: sql<number>`count(*) filter (where ${res.rejected} = '' and ${res.cbaStatus} = 'Not registered')::int`,
    possible: sql<number>`count(*) filter (where ${res.rejected} = '' and ${res.cbaStatus} like 'Possible%')::int`,
    registered: sql<number>`count(*) filter (where ${res.rejected} = '' and ${res.cbaStatus} like 'Registered%')::int`,
    added: sql<number>`count(*) filter (where ${res.leadId} is not null)::int`,
  }).from(res).where(inArray(res.jobId, rows.map((r) => r.id))).groupBy(res.jobId);
  const hs = await db.select().from(helpers);
  return rows.map((j) => {
    const h = hs.find((x) => x.id === j.helperId);
    const c = counts.find((x) => x.jobId === j.id);
    return {
      id: j.id, label: j.label, status: j.status, wanted: j.wanted, message: j.message, cbaPending: j.cbaPending,
      progress: j.progress, params: j.params, createdAt: j.createdAt.toISOString(), updatedAt: j.updatedAt.toISOString(),
      helperOnline: !!h && isOnline(h) && !!j.heartbeatAt && Date.now() - j.heartbeatAt.getTime() < 180_000,
      counts: { found: Number(c?.found ?? 0), leads: Number(c?.leads ?? 0), possible: Number(c?.possible ?? 0), registered: Number(c?.registered ?? 0), added: Number(c?.added ?? 0) },
    };
  });
}

