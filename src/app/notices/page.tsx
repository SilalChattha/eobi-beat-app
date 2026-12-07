import { footerDefaults, teamFor } from "@/lib/server";
import Link from "next/link";
import { pdfView } from "@/lib/pdfLink";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireMe } from "@/lib/session";
import { Shell } from "@/components/AppShell";
import { PageHeader, Empty } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { dmy } from "@/lib/dates";
import { VoidButton } from "@/components/VoidButton";
import { BatchDate } from "@/components/BatchDate";
import { SentNotices, type SentRow } from "@/components/SentNotices";

export const dynamic = "force-dynamic";

export default async function Notices({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const me = await requireMe();
  const tab = (await searchParams).tab === "sent" ? "sent" : "batches";
  const tabs = (
    <div className="mb-3 flex gap-1 px-4 lg:px-0" role="tablist">
      {([["batches", "Batches"], ["sent", "Sent notices"]] as const).map(([k, l]) => (
        <Link key={k} href={k === "sent" ? "/notices?tab=sent" : "/notices"} replace role="tab" aria-selected={tab === k}
          className={`chip ${tab === k ? "chip-on" : ""}`}>{l}</Link>
      ))}
    </div>
  );
  if (tab === "sent") {
    // every notice sent (issued in a batch or recorded from paper), newest first
    const rows: SentRow[] = me.beatIds.length ? (await db.select({
      id: schema.notices.id, leadId: schema.notices.leadId, name: schema.leads.name, area: schema.leads.area, type: schema.notices.type,
      refNo: schema.notices.refNo, issueDate: schema.notices.issueDate, batchId: schema.notices.batchId,
    }).from(schema.notices).innerJoin(schema.leads, eq(schema.leads.id, schema.notices.leadId))
      .where(and(inArray(schema.leads.beatId, me.beatIds), eq(schema.notices.voided, false)))
      .orderBy(desc(schema.notices.issueDate), desc(schema.notices.id)).limit(20000)).map((r) => ({ ...r, recorded: !r.batchId })) : [];
    const [office] = await db.select({ p: schema.offices.refPrefix }).from(schema.offices).limit(1);
    return (
      <Shell width="narrow">
        <PageHeader title="Notices" sub="Find any notice already sent and reprint it" right={<Link href="/leads?filter=due" className="btn btn-primary min-h-10 px-3.5 text-[13px]">New batch</Link>} />
        {tabs}
        <SentNotices rows={rows} refPrefix={office?.p ?? ""} defaults={{ hasSignature: !!me.signatureDataUrl, ...footerDefaults(me), team: await teamFor(me) }} />
      </Shell>
    );
  }
  const batches = me.beatIds.length ? await db.select({
    b: schema.noticeBatches, by: schema.users.name,
    n: sql<number>`(select count(*)::int from notices where batch_id = "notice_batches"."id")`,
    first: sql<string>`(select min(ref_no) from notices where batch_id = "notice_batches"."id")`,
    last: sql<string>`(select max(ref_no) from notices where batch_id = "notice_batches"."id")`,
  }).from(schema.noticeBatches).innerJoin(schema.users, eq(schema.users.id, schema.noticeBatches.createdBy))
    .where(inArray(schema.noticeBatches.beatId, me.beatIds)).orderBy(desc(schema.noticeBatches.createdAt)).limit(50) : [];
  return (
    <Shell width="narrow">
      <PageHeader title="Notices" sub="Batches you and your team generated" right={<Link href="/leads?filter=due" className="btn btn-primary min-h-10 px-3.5 text-[13px]">New batch</Link>} />
      {tabs}
      {batches.length === 0 ? <Empty title="No batches yet" body="Go to Leads → Letter due, select businesses and tap Generate." /> : null}
      <div className="flex flex-col gap-2.5 px-4 lg:px-0">
        {batches.map(({ b, by, n, first, last }) => (
          <div key={b.id} className={`card p-3.5 ${b.voidedAt ? "opacity-60" : ""}`}>
            <div className="flex items-baseline justify-between">
              <span className="text-[15px] font-semibold">{n} letters · {dmy(b.issueDate)}</span>
              <span className="text-[12px] text-muted">#{b.id}</span>
            </div>
            <div className="text-[12px] text-muted">Ref {first}{n > 1 ? `–${last}` : ""} · by {by}{b.signedBy ? " · signed" : " · unsigned"}{b.voidedAt ? " · CANCELLED" : ""}</div>
            {!b.voidedAt ? (
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Link href={pdfView(`/api/notices/${b.id}/pdf`, `Notices batch ${b.id} (${dmy(b.issueDate)})`, "/notices")} className="btn btn-ghost min-h-9 flex-1 text-[13px]"><Icon name="doc" size={16} />PDF</Link>
                <Link href={pdfView(`/api/notices/${b.id}/register?format=pdf`, `Dispatch register batch ${b.id} (${dmy(b.issueDate)})`, "/notices")} className="btn btn-ghost min-h-9 flex-1 text-[13px]"><Icon name="list" size={16} />Dispatch list</Link>
                <a href={`/api/notices/${b.id}/register`} className="btn btn-ghost min-h-9 flex-1 text-[13px]"><Icon name="download" size={16} />Excel</a>
                {b.createdBy === me.id || me.role === "admin" ? <VoidButton batchId={b.id} /> : null}
                <BatchDate batchId={b.id} date={b.issueDate} />
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </Shell>
  );
}
