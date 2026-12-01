import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireMe } from "@/lib/session";
import { jobViews } from "@/lib/finderData";
import { helperStatus } from "@/lib/helper";
import { campaignsFor, myBeats } from "@/lib/server";
import { checkDirectory } from "@/lib/directory";
import { Shell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { FinderJob, type ResultView } from "@/components/FinderJob";

export const dynamic = "force-dynamic";

export default async function FinderJobPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMe();
  const { id } = await params;
  const [j] = await jobViews(eq(schema.finderJobs.id, Number(id)), 1);
  const [raw] = await db.select({ createdBy: schema.finderJobs.createdBy, log: schema.finderJobs.log }).from(schema.finderJobs).where(eq(schema.finderJobs.id, Number(id)));
  if (!j || (raw.createdBy !== me.id && me.role !== "admin")) notFound();
  const rows = await db.select().from(schema.finderResults).where(eq(schema.finderResults.jobId, j.id)).orderBy(asc(schema.finderResults.name));
  // businesses CBA hasn't been asked about yet: check them against the region directory meanwhile
  const unchecked = rows.filter((r) => !r.rejected && !r.cbaStatus).slice(0, 150);
  const dir = new Map<number, { verdict: string; name: string; code: string }>();
  for (const r of unchecked) {
    const d = await checkDirectory(me, r.name, String((r.data as Record<string, unknown>).address ?? ""), 1);
    if (!d.searched) break;
    const m = d.matches[0];
    dir.set(r.id, m ? { verdict: m.verdict, name: m.name, code: m.mainCode } : { verdict: "none", name: "", code: "" });
  }
  const results: ResultView[] = rows.map((r) => {
    const d = r.data as Record<string, unknown>;
    const cba = d.cba as { matches?: { name?: string; main_code?: string; region?: string }[] } | undefined;
    return {
      id: r.id, name: r.name, sector: r.sector, rejected: r.rejected, cbaStatus: r.cbaStatus, priority: r.priority, leadId: r.leadId,
      category: String(d.category ?? ""), address: String(d.address ?? ""), phone: String(d.phone ?? ""), website: String(d.website ?? ""),
      reviews: Number(d.reviews ?? 0) || 0, rating: String(d.rating ?? ""), sizeReason: String(d.size_reason ?? ""), url: String(d.url ?? ""),
      distance: Number(d.distance_m ?? 0) || 0, cbaMatch: cba?.matches?.[0] ? `${cba.matches[0].name} · ${cba.matches[0].main_code ?? ""}${cba.matches[0].region ? ` · ${cba.matches[0].region}` : ""}` : "",
      dir: dir.get(r.id) ?? null,
    };
  });
  const [camps, beats, hs] = await Promise.all([campaignsFor(me), myBeats(me), helperStatus()]);
  return (
    <Shell>
      <PageHeader title={j.label} back="/finder" sub="Lead Finder search" />
      <FinderJob j={j} log={raw.log ?? []} results={results} lists={camps.map((c) => ({ id: c.id, name: c.name }))} beats={beats.map((b) => ({ id: b.id, name: b.name }))}
        helper={{ online: hs.onlineCount, cba: hs.cbaOnline }} />
    </Shell>
  );
}
