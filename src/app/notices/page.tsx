import Link from "next/link";
import { pdfView } from "@/lib/pdfLink";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireMe } from "@/lib/session";
import { Shell } from "@/components/AppShell";
import { PageHeader, Empty } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { dmy } from "@/lib/dates";
import { VoidButton } from "@/components/VoidButton";
import { BatchDate } from "@/components/BatchDate";

export const dynamic = "force-dynamic";

export default async function Notices() {
  const me = await requireMe();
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
                <a href={`/api/notices/${b.id}/register`} className="btn btn-ghost min-h-9 flex-1 text-[13px]"><Icon name="download" size={16} />Register</a>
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
