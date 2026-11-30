import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireMe } from "@/lib/session";
import { campaignsFor, unseenLeadIds } from "@/lib/server";
import { Shell } from "@/components/BottomNav";
import { LeadsList } from "@/components/LeadsList";
import { Live } from "@/components/Live";
import { todayPK } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ c?: string; q?: string; filter?: string }> }) {
  const me = await requireMe();
  const sp = await searchParams;
  const camps = await campaignsFor(me);
  const campaignId = sp.c === "all" ? null : Number(sp.c) || null;
  const where = me.beatIds.length
    ? campaignId ? and(inArray(schema.leads.beatId, me.beatIds), eq(schema.leads.campaignId, campaignId)) : inArray(schema.leads.beatId, me.beatIds)
    : undefined;
  const rows = where ? await db.select({
    id: schema.leads.id, name: schema.leads.name, address: schema.leads.address, location: schema.leads.location, area: schema.leads.area,
    phones: schema.leads.phones, status: schema.leads.status, nextFollowUp: schema.leads.nextFollowUp, campaignId: schema.leads.campaignId,
    contactPerson: schema.leads.contactPerson, eobiNo: schema.leads.eobiNo, rowIndex: schema.leads.rowIndex,
  }).from(schema.leads).where(where) : [];
  const ids = rows.map((r) => r.id);
  const ns = ids.length ? await db.select({ leadId: schema.notices.leadId, type: schema.notices.type, refNo: schema.notices.refNo, issueDate: schema.notices.issueDate, voided: schema.notices.voided })
    .from(schema.notices).where(inArray(schema.notices.leadId, ids)) : [];
  const unseen = await unseenLeadIds(me);
  return (
    <Shell>
      <Live />
      <LeadsList
        leads={rows}
        notices={ns}
        unseen={unseen}
        campaigns={camps.map((c) => ({ id: c.id, name: c.name }))}
        campaignId={campaignId}
        initialQ={sp.q ?? ""}
        initialFilter={sp.filter ?? "all"}
        today={todayPK()}
      />
    </Shell>
  );
}
