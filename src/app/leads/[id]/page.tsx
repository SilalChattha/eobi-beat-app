import { notFound } from "next/navigation";
import { requireMe } from "@/lib/session";
import { defaultFooter, leadFile, officesForLeads } from "@/lib/server";
import { LeadView } from "@/components/LeadView";
import { todayPK } from "@/lib/dates";
import { Shell } from "@/components/AppShell";

export const dynamic = "force-dynamic";

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMe();
  const { id } = await params;
  let f;
  try { f = await leadFile(me, Number(id)); } catch { notFound(); }
  const iso = (d: Date) => d.toISOString();
  const [office] = await officesForLeads([f.lead.id]);
  const foot = defaultFooter(me);
  return (
    <Shell bottomNav={false}>
    <LeadView
      me={{ id: me.id, name: me.name, color: me.color }}
      today={todayPK()}
      lead={{
        id: f.lead.id, name: f.lead.name, address: f.lead.address, location: f.lead.location, area: f.lead.area, category: f.lead.category,
        contactPerson: f.lead.contactPerson, phones: f.lead.phones, insuredPersons: f.lead.insuredPersons, eobiNo: f.lead.eobiNo,
        status: f.lead.status, nextFollowUp: f.lead.nextFollowUp, followUpNote: f.lead.followUpNote, extra: f.lead.extra,
        starred: f.lead.starred, resolvedAt: f.lead.resolvedAt ? iso(f.lead.resolvedAt) : null,
        resolvedBy: f.lead.resolvedBy ? (f.members.find((m) => m.id === f.lead.resolvedBy)?.name ?? "a colleague") : null,
      }}
      fieldDefs={f.campaign?.fieldDefs ?? []}
      campaignName={f.campaign?.name ?? ""}
      notices={f.notices.map((n) => ({ id: n.id, type: n.type, refNo: n.refNo, issueDate: n.issueDate, voided: n.voided, batchId: n.batchId }))}
      activities={f.activities.map((x) => ({ id: x.a.id, kind: x.a.kind, outcome: x.a.outcome, note: x.a.note, categories: Array.isArray(x.a.meta?.categories) ? (x.a.meta.categories as string[]) : [], userId: x.a.userId, userName: x.userName ?? "Someone", userColor: x.userColor ?? "#5B675F", at: iso(x.a.createdAt) }))}
      changes={f.changes.map((x) => ({ id: x.c.id, field: x.c.field, oldValue: x.c.oldValue, newValue: x.c.newValue, userId: x.c.userId, userName: x.userName ?? "Someone", userColor: x.userColor ?? "#5B675F", at: iso(x.c.createdAt) }))}
      seenAt={f.seenAt}
      members={f.members}
      office={office ? { name: office.name, refPrefix: office.refPrefix } : { name: "", refPrefix: "" }}
      signoff={{ name: foot.name, cell: foot.cell }}
      waTemplate={me.waMessage ?? null}
    />
    </Shell>
  );
}
