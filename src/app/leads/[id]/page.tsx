import { notFound } from "next/navigation";
import { requireMe } from "@/lib/session";
import { defaultFooter, footerDefaults, leadFile, officesForLeads, teamFor } from "@/lib/server";
import { LeadView } from "@/components/LeadView";
import { todayPK } from "@/lib/dates";
import { Shell } from "@/components/AppShell";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { floorLabel, placeList } from "@/lib/places";
import { flagFor } from "@/lib/eobi";
import { helperStatus } from "@/lib/helper";
import { desc } from "drizzle-orm";

/** Businesses in the same building (same list) not contacted yet, nearest floor/suite after this one first. */
async function sameBuilding(lead: { id: number; campaignId: number | null }) {
  if (!lead.campaignId) return { building: "", next: [] as { id: number; name: string; where: string }[] };
  const rows = await db.select({ id: schema.leads.id, name: schema.leads.name, address: schema.leads.address, location: schema.leads.location, area: schema.leads.area })
    .from(schema.leads).where(and(eq(schema.leads.campaignId, lead.campaignId), isNull(schema.leads.resolvedAt)));
  const places = placeList(rows);
  const me = places.get(lead.id);
  if (!me?.building) return { building: "", next: [] };
  const peers = rows.filter((r) => r.id !== lead.id && places.get(r.id)!.building === me.building);
  if (!peers.length) return { building: me.building, next: [] };
  const done = new Set((await db.selectDistinct({ id: schema.activities.leadId }).from(schema.activities)
    .where(and(inArray(schema.activities.leadId, peers.map((p) => p.id)), sql`${schema.activities.kind} in ('call_out','call_in','visit','visit_in','whatsapp','info')`))).map((r) => r.id));
  const todo = peers.filter((p) => !done.has(p.id)).sort((a, b) => places.get(a.id)!.sort - places.get(b.id)!.sort || a.name.localeCompare(b.name));
  // carry on upwards from this floor, then wrap round to the floors below
  const after = todo.filter((p) => places.get(p.id)!.sort >= me.sort);
  const ordered = [...after, ...todo.filter((p) => places.get(p.id)!.sort < me.sort)];
  return {
    building: me.building, left: todo.length,
    next: ordered.slice(0, 3).map((p) => { const u = places.get(p.id)!; return { id: p.id, name: p.name, where: [u.floor !== null ? floorLabel(u.floor) : "", u.suite ? `#${u.suite}` : ""].filter(Boolean).join(" · ") }; }),
  };
}

export const dynamic = "force-dynamic";

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMe();
  const { id } = await params;
  let f;
  try { f = await leadFile(me, Number(id)); } catch { notFound(); }
  const iso = (d: Date) => d.toISOString();
  const [office] = await officesForLeads([f.lead.id]);
  const foot = defaultFooter(me);
  const nearby = await sameBuilding({ id: f.lead.id, campaignId: f.lead.campaignId });
  const [lastCheck] = await db.select({ id: schema.cbaChecks.id, status: schema.cbaChecks.status, result: schema.cbaChecks.result, doneAt: schema.cbaChecks.doneAt })
    .from(schema.cbaChecks).where(eq(schema.cbaChecks.leadId, f.lead.id)).orderBy(desc(schema.cbaChecks.id)).limit(1);
  const cbaOnline = (await helperStatus()).cbaOnline;
  const flag = await flagFor(f.lead.id);
  // which letters were issued signed / with an area officer (letters recorded from paper have neither)
  const batchIds = [...new Set(f.notices.map((n) => n.batchId).filter((x): x is number => !!x))];
  const batches = new Map((batchIds.length ? await db.select({ id: schema.noticeBatches.id, signedBy: schema.noticeBatches.signedBy, officerName: schema.noticeBatches.officerName })
    .from(schema.noticeBatches).where(inArray(schema.noticeBatches.id, batchIds)) : []).map((b) => [b.id, b]));
  const team = await teamFor(me);
  return (
    <Shell bottomNav={false}>
    <LeadView
      me={{ id: me.id, name: me.name, color: me.color }}
      today={todayPK()}
      lead={{
        id: f.lead.id, name: f.lead.name, address: f.lead.address, location: f.lead.location, area: f.lead.area, category: f.lead.category,
        contactPerson: f.lead.contactPerson, phones: f.lead.phones, businessStarted: f.lead.businessStarted, insuredPersons: f.lead.insuredPersons, eobiNo: f.lead.eobiNo,
        status: f.lead.status, nextFollowUp: f.lead.nextFollowUp, followUpNote: f.lead.followUpNote, extra: f.lead.extra,
        starred: f.lead.starred, resolvedAt: f.lead.resolvedAt ? iso(f.lead.resolvedAt) : null,
        resolvedBy: f.lead.resolvedBy ? (f.members.find((m) => m.id === f.lead.resolvedBy)?.name ?? "a colleague") : null,
        lat: f.lead.lat, lng: f.lead.lng, geo: f.lead.geo, contacts: f.lead.contacts,
      }}
      fieldDefs={f.campaign?.fieldDefs ?? []}
      campaignName={f.campaign?.name ?? ""}
      notices={f.notices.map((n) => ({ id: n.id, type: n.type, refNo: n.refNo, issueDate: n.issueDate, voided: n.voided, batchId: n.batchId, signed: !!(n.batchId && batches.get(n.batchId)?.signedBy), footer: !!(n.batchId && batches.get(n.batchId)?.officerName) }))}
      reprint={{ hasSignature: !!me.signatureDataUrl, ...footerDefaults(me), team }}
      activities={f.activities.map((x) => ({ id: x.a.id, kind: x.a.kind, outcome: x.a.outcome, note: x.a.note, categories: Array.isArray(x.a.meta?.categories) ? (x.a.meta.categories as string[]) : [], userId: x.a.userId, userName: x.userName ?? "Someone", userColor: x.userColor ?? "#5B675F", at: iso(x.a.createdAt) }))}
      changes={f.changes.map((x) => ({ id: x.c.id, field: x.c.field, oldValue: x.c.oldValue, newValue: x.c.newValue, userId: x.c.userId, userName: x.userName ?? "Someone", userColor: x.userColor ?? "#5B675F", at: iso(x.c.createdAt) }))}
      seenAt={f.seenAt}
      members={f.members}
      office={office ? { name: office.name, refPrefix: office.refPrefix } : { name: "", refPrefix: "" }}
      signoff={{ name: foot.name, cell: foot.cell }}
      waTemplate={me.waMessage ?? null}
      nearby={nearby}
      lastCheck={lastCheck ? { ...lastCheck, doneAt: lastCheck.doneAt?.toISOString() ?? null, result: lastCheck.result as never } : null}
      cbaOnline={cbaOnline}
      cbaFlag={flag && flag.state === "new" ? { ...flag, foundAt: flag.foundAt.toISOString() } : null}
    />
    </Shell>
  );
}
