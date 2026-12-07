import Link from "next/link";
import { and, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireMe } from "@/lib/session";
import { campaignsFor } from "@/lib/server";
import { todayPK } from "@/lib/dates";
import { planVisits, type PlanInput, type Why } from "@/lib/planner";
import { statusOf } from "@/lib/constants";
import { Shell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { Icon } from "@/components/Icon";

export const dynamic = "force-dynamic";

const WHY: Record<Why, { label: string; cls: string }> = {
  overdue: { label: "Overdue", cls: "bg-[#FFE4DE] text-[#9A2A1C]" },
  "follow-up due": { label: "Follow-up due", cls: "bg-[#FFF1D6] text-[#7A4300]" },
  new: { label: "Not visited", cls: "bg-[#E6F0FA] text-[#1D4F80]" },
  starred: { label: "★ Starred", cls: "bg-[#FEF3C7] text-[#92400E]" },
  "Plan B": { label: "Plan B", cls: "bg-[#F5F3FF] text-[#5B21B6]" },
  "notice sent": { label: "Notice sent", cls: "bg-[#EEF1ED] text-soft" },
  big: { label: "10+ IPs", cls: "bg-[#DCF5E5] text-[#0B5A33]" },
};

export default async function PlanPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await requireMe();
  const sp = await searchParams;
  const n = Math.min(60, Math.max(1, Number(sp.n) || 10));
  const camps = await campaignsFor(me);
  const c = sp.c && camps.some((x) => x.id === Number(sp.c)) ? Number(sp.c) : null;
  const today = todayPK();

  const rows: PlanInput[] = me.beatIds.length ? (await db.select({
    id: schema.leads.id, name: schema.leads.name, address: schema.leads.address, location: schema.leads.location, area: schema.leads.area,
    status: schema.leads.status, nextFollowUp: schema.leads.nextFollowUp, starred: schema.leads.starred, insuredPersons: schema.leads.insuredPersons,
    planB: sql<boolean>`exists (select 1 from activities a where a.lead_id = "leads"."id" and a.outcome like '%Plan B%')`,
    last: sql<{ at: string; cats: string[] } | null>`(select json_build_object('at', a.created_at, 'cats', coalesce(a.meta->'categories', '[]'::jsonb)) from activities a where a.lead_id = "leads"."id" and a.kind in ('call_out','call_in','visit','visit_in','whatsapp','info') order by a.created_at desc limit 1)`,
  }).from(schema.leads).where(and(inArray(schema.leads.beatId, me.beatIds), isNull(schema.leads.resolvedAt), c ? sql`${schema.leads.campaignId} = ${c}` : undefined)))
    .map((r) => ({ ...r, nextFollowUp: r.nextFollowUp ?? null, lastContactAt: r.last?.at ?? null, lastOutcome: (r.last?.cats as string[]) ?? [] })) : [];

  const plan = planVisits(rows, n, today, sp.at);
  const q = (extra: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    Object.entries({ n, c: c ?? undefined, at: sp.at, ...extra }).forEach(([k, v]) => { if (v !== undefined && v !== "") u.set(k, String(v)); });
    return `/plan?${u}`;
  };
  const first = plan.stops[0]?.floors[0]?.leads[0];

  return (
    <Shell>
      <PageHeader title="Plan my visits" back="/" sub="Businesses close together, most needed first" />
      <div className="flex flex-col gap-4 px-5 pb-10 lg:max-w-2xl lg:px-0">
        <form action="/plan" className="card flex flex-col gap-3 p-3.5">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1">
              <span className="label">Visits I intend to make</span>
              <span className="flex items-center gap-1">
                <Link href={q({ n: Math.max(1, n - 5) })} className="btn btn-ghost min-h-11 w-11 p-0 text-[18px]" aria-label="5 fewer">−</Link>
                <input name="n" type="number" inputMode="numeric" min={1} max={60} defaultValue={n} className="input w-20 text-center text-[18px] font-semibold" />
                <Link href={q({ n: Math.min(60, n + 5) })} className="btn btn-ghost min-h-11 w-11 p-0 text-[18px]" aria-label="5 more">+</Link>
              </span>
            </label>
            <label className="flex min-w-[180px] flex-1 flex-col gap-1">
              <span className="label">From</span>
              <select name="c" defaultValue={c ?? ""} className="input">
                <option value="">All my lists</option>
                {camps.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
            <button className="btn btn-primary min-h-11 px-5">Plan</button>
          </div>
          <p className="text-[12px] leading-snug text-muted">
            Picks one building if it can fill your visits, walked floor by floor, then others nearby. Follow-ups due, starred,
            Plan B and never-visited businesses come first. Registered, closed or under-5-staff ones, and anything seen in the last 3 days, are left out.
          </p>
        </form>

        {!plan.stops.length ? (
          <div className="card p-6 text-center text-[14px] text-muted">Nothing to visit with these settings.</div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <div className="text-[15px]"><b className="font-semibold">{plan.total} visit{plan.total === 1 ? "" : "s"}</b> <span className="text-muted">at {plan.stops.length} stop{plan.stops.length === 1 ? "" : "s"}</span></div>
              {first ? <Link href={`/leads/${first.id}`} className="btn btn-primary min-h-10 gap-1.5 px-4 text-[14px]">Start with the first<Icon name="chevron" size={15} className="-rotate-90" /></Link> : null}
            </div>
            {plan.stops.map((s, i) => (
              <section key={s.key} className="card overflow-hidden">
                <div className="flex items-start gap-3 border-b border-line bg-[#EDF0EB] px-4 py-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand text-[13px] font-bold text-white">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold">{s.building || `${s.vicinity}: shops not in a building`}</span>
                    <span className="block text-[12px] text-muted">{s.building ? s.vicinity : "Short walks between them"} · {s.count} visit{s.count === 1 ? "" : "s"}{s.left ? ` · ${s.left} more here` : ""}</span>
                  </span>
                </div>
                {s.floors.map((f) => (
                  <div key={String(f.floor)}>
                    {f.label ? <div className="border-b border-line bg-[#F7F8F6] px-4 py-1.5 text-[12px] font-semibold text-soft">{f.label} <span className="font-normal text-muted">· {f.leads.length}</span></div> : null}
                    {f.leads.map((l) => (
                      <Link key={l.id} href={`/leads/${l.id}`} className="flex items-center gap-3 border-b border-[#F1F3F0] px-4 py-2.5 last:border-0 hover:bg-[#FAFBF9]">
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center gap-1.5">
                            {l.suite ? <span className="shrink-0 rounded bg-[#EEF1ED] px-1.5 py-px text-[10px] font-bold text-soft">#{l.suite}</span> : null}
                            <span className="truncate text-[14px] font-semibold">{l.name}</span>
                          </span>
                          <span className="mt-1 flex flex-wrap gap-1">
                            {l.why.map((w) => <span key={w} className={`rounded px-1.5 py-px text-[10px] font-semibold ${WHY[w].cls}`}>{WHY[w].label}</span>)}
                            {l.status !== "not_visited" ? <span className="rounded px-1.5 py-px text-[10px] font-medium text-muted">{statusOf(l.status).label}</span> : null}
                          </span>
                        </span>
                        <Icon name="chevron" size={16} className="shrink-0 -rotate-90 text-muted" />
                      </Link>
                    ))}
                  </div>
                ))}
              </section>
            ))}
            {plan.alternatives.length ? (
              <div className="flex flex-col gap-2">
                <span className="label">Or plan around</span>
                <div className="flex flex-wrap gap-2">
                  {plan.alternatives.map((a) => (
                    <Link key={a.key} href={q({ at: a.key })} className="flex flex-col rounded-xl border border-edge bg-white px-3 py-2 hover:border-brand">
                      <span className="text-[13px] font-semibold">{a.title}</span>
                      <span className="text-[11px] text-muted">{a.vicinity} · {a.count} to visit</span>
                    </Link>
                  ))}
                  {sp.at ? <Link href={q({ at: "" })} className="self-center text-[13px] font-semibold text-brand">Best pick</Link> : null}
                </div>
              </div>
            ) : null}
            {plan.skipped ? <p className="text-[12px] text-muted">{plan.skipped} businesses left out (registered, closed, under 5 staff, or seen in the last 3 days).</p> : null}
          </>
        )}
      </div>
    </Shell>
  );
}
