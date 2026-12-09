import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireMe } from "@/lib/session";
import { campaignsFor, footerDefaults, myBeats, teamFor, unseenLeadIds } from "@/lib/server";
import { CampaignsHome } from "@/components/CampaignsHome";
import { sql } from "drizzle-orm";
import { Shell } from "@/components/AppShell";
import { LeadsList } from "@/components/LeadsList";
import { Live } from "@/components/Live";
import { todayPK } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function LeadsPage({ searchParams }: { searchParams: Promise<{ c?: string; q?: string; filter?: string }> }) {
  const me = await requireMe();
  const sp = await searchParams;
  const camps = await campaignsFor(me);

  // No list, search or filter chosen: show the lists (campaigns) first.
  if (!sp.c && !sp.q && !sp.filter) {
    const beats = await myBeats(me);
    const ids = camps.map((c) => c.id);
    // resolved businesses are counted separately ("status" = "__resolved") so they don't clog the progress figures
    const counts = ids.length ? await db.select({
      c: schema.leads.campaignId,
      status: sql<string>`case when ${schema.leads.resolvedAt} is not null then '__resolved' else ${schema.leads.status} end`,
      n: sql<number>`count(*)::int`,
      starred: sql<number>`count(*) filter (where ${schema.leads.starred} and ${schema.leads.resolvedAt} is null)::int`,
    }).from(schema.leads).where(inArray(schema.leads.campaignId, ids)).groupBy(sql`1, 2`) : [];
    const due = ids.length ? (await db.execute<{ c: number; n: number }>(sql`
      select l.campaign_id as c, count(*)::int as n from leads l
      where l.campaign_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) and l.status in ('letter1','reminder1','final')
        and l.resolved_at is null
        and (select max(issue_date) from notices n where n.lead_id = l.id and not n.voided) <= now()::date - 7
      group by l.campaign_id`)).rows : [];
    const contacted = ids.length ? (await db.execute<{ c: number; n: number }>(sql`
      select l.campaign_id as c, count(*)::int as n from leads l
      where l.campaign_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) and l.resolved_at is null
        and exists (select 1 from activities a where a.lead_id = l.id and a.kind in ('call_out','call_in','visit','visit_in','whatsapp','info'))
      group by l.campaign_id`)).rows : [];
    const unseenIds = await unseenLeadIds(me);
    const unseenRows = unseenIds.length ? await db.select({ c: schema.leads.campaignId }).from(schema.leads).where(inArray(schema.leads.id, unseenIds)) : [];
    const sum = (id: number, keys: string[]) => counts.filter((r) => r.c === id && keys.includes(r.status)).reduce((a, r) => a + r.n, 0);
    const cards = camps.map((c) => ({
      id: c.id, name: c.name, beat: beats.find((b) => b.id === c.beatId)?.name ?? "", sourceFile: c.sourceFile, createdAt: c.createdAt.toISOString(),
      total: sum(c.id, counts.filter((r) => r.c === c.id && r.status !== "__resolved").map((r) => r.status)),
      resolved: sum(c.id, ["__resolved"]),
      starred: counts.filter((r) => r.c === c.id).reduce((a, r) => a + Number(r.starred), 0),
      worked: sum(c.id, ["contacted", "info_collected"]),
      letters: sum(c.id, ["letter1", "reminder1", "final"]),
      showcause: sum(c.id, ["showcause", "escalate"]),
      registered: sum(c.id, ["reg_in_progress", "registered"]),
      due: Number(due.find((d) => Number(d.c) === c.id)?.n ?? 0),
      contacted: Number(contacted.find((d) => Number(d.c) === c.id)?.n ?? 0),
      unseen: unseenRows.filter((r) => r.c === c.id).length,
    }));
    return (
      <Shell>
        <Live />
        <CampaignsHome campaigns={cards} totalLeads={cards.reduce((a, c) => a + c.total, 0)} />
      </Shell>
    );
  }
  const campaignId = sp.c === "all" ? null : Number(sp.c) || null;
  const where = me.beatIds.length
    ? campaignId ? and(inArray(schema.leads.beatId, me.beatIds), eq(schema.leads.campaignId, campaignId)) : inArray(schema.leads.beatId, me.beatIds)
    : undefined;
  const rows = where ? await db.select({
    id: schema.leads.id, name: schema.leads.name, address: schema.leads.address, location: schema.leads.location, area: schema.leads.area,
    phones: schema.leads.phones, status: schema.leads.status, nextFollowUp: schema.leads.nextFollowUp, campaignId: schema.leads.campaignId,
    contactPerson: schema.leads.contactPerson, eobiNo: schema.leads.eobiNo, rowIndex: schema.leads.rowIndex,
    starred: schema.leads.starred, resolved: sql<boolean>`${schema.leads.resolvedAt} is not null`, insuredPersons: schema.leads.insuredPersons,
    extra: schema.leads.extra, // the sheet's own columns, for ranking / filtering targets
    // categories are also saved as readable text ("Spoke to manager · Plan B"), which is the simplest thing to match on
    planB: sql<boolean>`exists (select 1 from activities a where a.lead_id = "leads"."id" and a.outcome like '%Plan B%')`,
    // the latest call, visit or WhatsApp: when, how, and by whom
    lastContact: sql<{ at: string; kind: string; by: number | null } | null>`(select json_build_object('at', a.created_at, 'kind', a.kind, 'by', a.user_id) from activities a where a.lead_id = "leads"."id" and a.kind in ('call_out','call_in','visit','visit_in','whatsapp','info') order by a.created_at desc limit 1)`,
    contactedBy: sql<number[]>`(select coalesce(array_agg(distinct a.user_id), '{}') from activities a where a.lead_id = "leads"."id" and a.user_id is not null and a.kind in ('call_out','call_in','visit','visit_in','whatsapp','info'))`,
  }).from(schema.leads).where(where) : [];
  const ids = rows.map((r) => r.id);
  const ns = ids.length ? await db.select({ id: schema.notices.id, leadId: schema.notices.leadId, type: schema.notices.type, refNo: schema.notices.refNo, issueDate: schema.notices.issueDate, voided: schema.notices.voided })
    .from(schema.notices).where(inArray(schema.notices.leadId, ids)) : [];
  const unseen = await unseenLeadIds(me);
  const people = await db.select({ id: schema.users.id, name: schema.users.name, color: schema.users.color }).from(schema.users);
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
        me={me.id}
        reprint={{ hasSignature: !!me.signatureDataUrl, ...footerDefaults(me), team: await teamFor(me) }}
        people={people}
        defs={Object.fromEntries(camps.map((c) => [c.id, c.fieldDefs.map((d) => ({ key: d.key, label: d.label }))]))}
      />
    </Shell>
  );
}
