import "server-only";
import { and, asc, desc, eq, gt, inArray, isNull, ne, sql, getTableColumns } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Me } from "./session";
import { canSeeBeat } from "./session";
import { todayPK } from "./dates";
import { cleanContacts, contactsOf, describeContacts, numbersIn, personLabel, summaryOf, withPerson, type Contact } from "./contacts";

const { leads, changes, activities, leadViews, presence, mentions, users, beatMembers, notices, campaigns } = schema;

export const EDITABLE = ["name", "address", "location", "area", "category", "contactPerson", "phones", "businessStarted", "insuredPersons", "eobiNo", "status", "nextFollowUp", "followUpNote"] as const;
export type Editable = (typeof EDITABLE)[number];
export type LeadPatch = Partial<Record<Editable, string | number | null>> & { extra?: Record<string, string>; contacts?: Contact[] };

export async function loadLeadFor(me: Me, leadId: number) {
  const [lead] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!lead || !canSeeBeat(me, lead.beatId)) throw new Error("Lead not found");
  return lead;
}

const norm = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** Apply a patch, recording one `changes` row per field that actually changed. */
export async function applyPatch(me: Me, leadId: number, patch: LeadPatch) {
  const lead = await loadLeadFor(me, leadId);
  const set: Record<string, unknown> = {};
  const rows: (typeof changes.$inferInsert)[] = [];
  for (const k of EDITABLE) {
    if (!(k in patch)) continue;
    let v = patch[k];
    if (k === "insuredPersons") v = v === "" || v === null || v === undefined ? null : Number(v);
    if (k === "nextFollowUp" || k === "businessStarted") v = v ? String(v) : null;
    if (norm(lead[k]) === norm(v)) continue;
    set[k] = v;
    rows.push({ leadId, userId: me.id, field: k, oldValue: norm(lead[k]) || null, newValue: norm(v) || null });
  }
  // the people at the business: the list, with contact person / phone kept in step
  if (patch.contacts) {
    const next = cleanContacts(patch.contacts);
    const before = contactsOf(lead);
    if (JSON.stringify(next) !== JSON.stringify(before)) {
      const s = summaryOf(next);
      set.contacts = next; set.contactPerson = s.contactPerson; set.phones = s.phones;
      rows.push({ leadId, userId: me.id, field: "contacts", oldValue: describeContacts(before) || null, newValue: describeContacts(next) || null });
    }
  } else if (lead.contacts?.length && ("contactPerson" in set || "phones" in set)) {
    // the contact person or phone edited directly: that's the main contact
    const [main, ...rest] = lead.contacts;
    const others = new Set(rest.flatMap((c) => numbersIn(c.phone).map((n) => n.replace(/\D/g, "").slice(-10))));
    const mainPhone = "phones" in set ? numbersIn(String(set.phones ?? "")).filter((n) => !others.has(n.replace(/\D/g, "").slice(-10))).join(", ") : main.phone;
    const next = [{ ...main, name: "contactPerson" in set ? String(set.contactPerson ?? "") : main.name, phone: mainPhone }, ...rest];
    set.contacts = next;
    Object.assign(set, summaryOf(next));
  }
  if (patch.extra) {
    const merged = { ...lead.extra };
    for (const [k, v] of Object.entries(patch.extra)) {
      if (norm(merged[k]) === norm(v)) continue;
      rows.push({ leadId, userId: me.id, field: `extra.${k}`, oldValue: norm(merged[k]) || null, newValue: norm(v) || null });
      merged[k] = v;
    }
    set.extra = merged;
  }
  if (!rows.length) return 0;
  await db.update(leads).set({ ...set, updatedAt: new Date(), updatedBy: me.id }).where(eq(leads.id, leadId));
  await db.insert(changes).values(rows);
  return rows.length;
}

export type LogInput = {
  leadId: number; kind: string; outcome?: string; note?: string; categories?: string[]; insuredPersons?: number | null;
  followUp?: string | null; status?: string | null; clientId?: string; at?: string;
  /** contact details edited while logging, saved on the business if given */
  contactPerson?: string; phones?: string; businessStarted?: string | null;
  /** the person met or spoken to: added to the business's people (or updated, if already there) */
  contact?: { name: string; designation?: string; phone?: string } | null;
  /** where the officer was when logging an in-person visit: pins the business (and its building) for Near me */
  pos?: { lat: number; lng: number; acc: number } | null;
};

export async function logActivity(me: Me, input: LogInput) {
  const lead = await loadLeadFor(me, input.leadId);
  const met = input.contact?.name?.trim() ? { name: input.contact.name.trim().slice(0, 120), designation: (input.contact.designation ?? "").trim().slice(0, 60), phone: (input.contact.phone ?? "").trim().slice(0, 80) } : null;
  const inserted = await db.insert(activities).values({
    leadId: lead.id, userId: me.id, kind: input.kind,
    // who was met shows with the visit everywhere ("Met Ali Raza (Owner). …")
    note: met ? `Met ${personLabel(met)}.${input.note ? ` ${input.note}` : ""}` : input.note ?? "",
    // categories are kept as a list (meta) and as readable text (outcome) for exports and older screens
    outcome: input.categories?.length ? input.categories.join(" · ") : input.outcome ?? "",
    meta: { ...(input.categories?.length ? { categories: input.categories.slice(0, 20).map((c) => String(c).slice(0, 60)) } : {}), ...(met ? { met } : {}) },
    clientId: input.clientId ?? null, createdAt: input.at ? new Date(input.at) : new Date(),
  }).onConflictDoNothing().returning({ id: activities.id });
  if (!inserted.length) return { duplicate: true };
  const patch: LeadPatch = {};
  if (input.status && input.status !== lead.status) patch.status = input.status;
  if (input.followUp !== undefined) patch.nextFollowUp = input.followUp;
  if (input.insuredPersons !== undefined && input.insuredPersons !== null && input.insuredPersons !== lead.insuredPersons) patch.insuredPersons = input.insuredPersons;
  const cp = input.contactPerson?.trim().slice(0, 120);
  if (cp && cp !== lead.contactPerson) patch.contactPerson = cp;
  if (input.phones !== undefined && input.phones.trim().slice(0, 120) !== lead.phones) patch.phones = input.phones.trim().slice(0, 120);
  if (input.businessStarted !== undefined && (input.businessStarted === null || /^\d{4}-\d{2}-\d{2}$/.test(input.businessStarted))) patch.businessStarted = input.businessStarted;
  // the person met joins the business's people (or their designation / number is updated)
  if (met) {
    const next = withPerson(contactsOf(lead), met);
    if (JSON.stringify(next) !== JSON.stringify(contactsOf(lead))) { patch.contacts = next; delete patch.contactPerson; delete patch.phones; }
  }
  if (Object.keys(patch).length) await applyPatch(me, lead.id, patch);
  await db.update(leads).set({ updatedAt: new Date(), updatedBy: me.id }).where(eq(leads.id, lead.id));
  // standing at the business: its position, unless it already has one set on site or by hand
  const pos = input.pos;
  if (input.kind === "visit" && pos && Number.isFinite(pos.lat) && Number.isFinite(pos.lng) && pos.acc <= 100 && lead.geo !== "site" && lead.geo !== "map") {
    try {
      const { setLeadPosition } = await import("./geo");
      await setLeadPosition(me, lead.id, pos, "site");
    } catch (e) { console.error("visit position not saved", e); }
  }
  // @mentions: match "@Firstname" against other members of the beat
  if (input.note && input.note.includes("@")) {
    const members = await db.select({ id: users.id, name: users.name }).from(users)
      .innerJoin(beatMembers, eq(beatMembers.userId, users.id)).where(eq(beatMembers.beatId, lead.beatId));
    const hits = members.filter((m) => m.id !== me.id && new RegExp(`@${m.name.split(" ")[0]}\\b`, "i").test(input.note!));
    if (hits.length) await db.insert(mentions).values(hits.map((h) => ({ activityId: inserted[0].id, leadId: lead.id, userId: h.id, byUserId: me.id })));
  }
  return { id: inserted[0].id };
}

/** Kinds of activity in each filter of the activity feed. */
export const FEED_KINDS: Record<string, string[]> = {
  visits: ["visit", "visit_in"],
  calls: ["call_out", "call_in", "whatsapp"],
  notices: ["notice"],
  notes: ["note", "info"],
};

/** Latest activity across my beats, newest first: visits, calls, letters, notes (not imports). */
export async function recentActivity(me: Me, opts: { kind?: string; mine?: boolean; limit?: number } = {}) {
  if (!me.beatIds.length) return [];
  const kinds = opts.kind && FEED_KINDS[opts.kind] ? FEED_KINDS[opts.kind] : [...Object.values(FEED_KINDS).flat(), "resolved", "reopened"];
  const rows = await db.select({
    id: activities.id, kind: activities.kind, outcome: activities.outcome, note: activities.note, meta: activities.meta, at: activities.createdAt,
    userId: activities.userId, userName: users.name, userColor: users.color,
    leadId: leads.id, leadName: leads.name, location: leads.location, area: leads.area,
  }).from(activities)
    .innerJoin(leads, eq(leads.id, activities.leadId))
    .leftJoin(users, eq(users.id, activities.userId))
    .where(and(inArray(leads.beatId, me.beatIds), inArray(activities.kind, kinds), opts.mine ? eq(activities.userId, me.id) : undefined))
    .orderBy(desc(activities.createdAt), desc(activities.id))
    .limit(Math.min(Math.max(opts.limit ?? 50, 1), 500));
  return rows.map((r) => ({
    ...r, at: r.at.toISOString(),
    categories: Array.isArray(r.meta?.categories) ? (r.meta.categories as string[]) : [],
    where: [r.location, r.area].filter(Boolean).join(" · "),
  }));
}
export type FeedItem = Awaited<ReturnType<typeof recentActivity>>[number];

export async function markSeen(me: Me, leadId: number) {
  await db.insert(leadViews).values({ userId: me.id, leadId, seenAt: new Date() })
    .onConflictDoUpdate({ target: [leadViews.userId, leadViews.leadId], set: { seenAt: new Date() } });
  await db.update(mentions).set({ readAt: new Date() }).where(and(eq(mentions.userId, me.id), eq(mentions.leadId, leadId)));
}

export async function heartbeat(me: Me, leadId: number | null) {
  await db.insert(presence).values({ userId: me.id, leadId, at: new Date() })
    .onConflictDoUpdate({ target: presence.userId, set: { leadId, at: new Date() } });
}

/** Lead ids (in my beats) where someone else changed or logged something since I last looked. */
export async function unseenLeadIds(me: Me, beatIds = me.beatIds): Promise<number[]> {
  if (!beatIds.length) return [];
  const rows = await db.execute<{ id: number }>(sql`
    select l.id from leads l
    left join lead_views v on v.lead_id = l.id and v.user_id = ${me.id}
    where l.beat_id in (${sql.join(beatIds.map((b) => sql`${b}`), sql`, `)})
      and l.updated_at > coalesce(v.seen_at, '-infinity'::timestamptz)
      and (exists (select 1 from changes c where c.lead_id = l.id and c.user_id <> ${me.id} and c.created_at > coalesce(v.seen_at, '-infinity'::timestamptz))
        or exists (select 1 from activities a where a.lead_id = l.id and a.user_id <> ${me.id} and a.created_at > coalesce(v.seen_at, '-infinity'::timestamptz)))
  `);
  return rows.rows.map((r) => Number(r.id));
}

/** My beats. With more than one region in the system, names carry the region code ("LHRN Beat D"). */
export async function myBeats(me: Me) {
  if (!me.beatIds.length) return [];
  const rows = await db.select({ b: schema.beats, code: schema.offices.code }).from(schema.beats)
    .innerJoin(schema.offices, eq(schema.offices.id, schema.beats.officeId))
    .where(inArray(schema.beats.id, me.beatIds)).orderBy(asc(schema.offices.code), asc(schema.beats.name));
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.offices);
  return rows.map((r) => ({ ...r.b, name: n > 1 ? `${r.code} ${r.b.name}` : r.b.name }));
}

export async function campaignsFor(me: Me) {
  if (!me.beatIds.length) return [];
  return db.select().from(campaigns).where(inArray(campaigns.beatId, me.beatIds)).orderBy(desc(campaigns.createdAt));
}

export async function todayData(me: Me) {
  const today = todayPK();
  if (!me.beatIds.length) return { today, week: { visits: [0, 0], contacts: [0, 0], letters: [0, 0] } as Record<"visits" | "contacts" | "letters", [number, number]>, campaigns: [], due: [], starred: [], unseen: 0, unseenSummary: [], mentions: [], noticeDue: 0 };
  const beatFilter = and(inArray(leads.beatId, me.beatIds), isNull(leads.resolvedAt));
  const camps = await campaignsFor(me);
  const counts = await db.select({ campaignId: leads.campaignId, status: leads.status, n: sql<number>`count(*)::int` })
    .from(leads).where(beatFilter).groupBy(leads.campaignId, leads.status);
  // follow-ups due, only for businesses someone has actually been in touch with (call, visit, WhatsApp, info);
  // letters issued in bulk also set a follow-up date, and those would bury the real ones
  // touch: how we've been in touch — "person" (visited, either way), else "call", else "whatsapp" (messages / info only)
  const CONTACT = sql.raw(`('call_out','call_in','visit','visit_in','whatsapp','info')`);
  const LID = sql.raw(`"leads"."id"`); // spelled out: inside a select, drizzle can drop the table name and a.lead_id = "id" would hit activities.id
  const due = await db.select({
    ...getTableColumns(leads),
    touch: sql<"person" | "call" | "whatsapp">`case
      when exists (select 1 from activities a where a.lead_id = ${LID} and a.kind in ('visit','visit_in')) then 'person'
      when exists (select 1 from activities a where a.lead_id = ${LID} and a.kind in ('call_out','call_in')) then 'call'
      else 'whatsapp' end`,
    lastKind: sql<string>`(select a.kind from activities a where a.lead_id = ${LID} and a.kind in ${CONTACT} order by a.created_at desc limit 1)`,
    lastAt: sql<string>`(select a.created_at from activities a where a.lead_id = ${LID} and a.kind in ${CONTACT} order by a.created_at desc limit 1)`,
  }).from(leads)
    .where(and(beatFilter, sql`${leads.nextFollowUp} is not null and ${leads.nextFollowUp} <= ${today}`,
      sql`exists (select 1 from activities a where a.lead_id = ${LID} and a.kind in ${CONTACT})`))
    .orderBy(asc(leads.nextFollowUp)).limit(200);
  const starred = await db.select().from(leads).where(and(beatFilter, eq(leads.starred, true))).orderBy(desc(leads.updatedAt)).limit(12);
  const unseenIds = await unseenLeadIds(me);
  const unseenSummary = unseenIds.length ? await db.select({ userId: changes.userId, name: users.name, n: sql<number>`count(distinct ${changes.leadId})::int` })
    .from(changes).innerJoin(users, eq(users.id, changes.userId))
    .where(and(inArray(changes.leadId, unseenIds), ne(changes.userId, me.id))).groupBy(changes.userId, users.name) : [];
  const myMentions = await db.select({ id: mentions.id, leadId: mentions.leadId, leadName: leads.name, by: users.name, note: activities.note, at: mentions.createdAt })
    .from(mentions).innerJoin(leads, eq(leads.id, mentions.leadId)).innerJoin(activities, eq(activities.id, mentions.activityId))
    .leftJoin(users, eq(users.id, mentions.byUserId))
    .where(and(eq(mentions.userId, me.id), sql`${mentions.readAt} is null`)).orderBy(desc(mentions.createdAt)).limit(10);
  // letters due: leads with a letter sent ≥7 days ago and nothing since, plus contacted leads with no letter
  const noticeDueRows = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from leads l
    where l.beat_id in (${sql.join(me.beatIds.map((b) => sql`${b}`), sql`, `)})
      and l.status in ('letter1','reminder1','final') and l.resolved_at is null
      and (select max(issue_date) from notices n where n.lead_id = l.id and not n.voided) <= ${today}::date - 7`);
  // my week so far vs last week (weeks start Monday, Pakistan time): visits, calls & WhatsApp, letters
  const week = await db.execute<{ kind: string; wk: string; n: number }>(sql`
    select case when kind in ('visit','visit_in') then 'visits' when kind in ('call_out','call_in','whatsapp') then 'contacts' else 'letters' end as kind,
      case when (created_at at time zone 'Asia/Karachi')::date >= date_trunc('week', ${today}::date) then 'this' else 'last' end as wk, count(*)::int as n
    from activities
    where user_id = ${me.id} and kind in ('visit','visit_in','call_out','call_in','whatsapp','notice')
      and coalesce(meta->>'backdated', '') <> 'true' -- old letters added today weren't sent this week
      and (created_at at time zone 'Asia/Karachi')::date >= date_trunc('week', ${today}::date) - interval '7 days'
    group by 1, 2`);
  const wk = (k: string, w: string) => Number(week.rows.find((r) => r.kind === k && r.wk === w)?.n ?? 0);
  return {
    today,
    week: { visits: [wk("visits", "this"), wk("visits", "last")], contacts: [wk("contacts", "this"), wk("contacts", "last")], letters: [wk("letters", "this"), wk("letters", "last")] } as Record<"visits" | "contacts" | "letters", [number, number]>,
    campaigns: camps.map((c) => {
      const byStatus: Record<string, number> = {};
      counts.filter((r) => r.campaignId === c.id).forEach((r) => { byStatus[r.status] = r.n; });
      const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
      return { id: c.id, name: c.name, total, byStatus };
    }),
    due, starred, unseen: unseenIds.length, unseenSummary, mentions: myMentions, noticeDue: Number(noticeDueRows.rows[0]?.n ?? 0),
  };
}

export async function leadFile(me: Me, leadId: number) {
  const lead = await loadLeadFor(me, leadId);
  const [view] = await db.select().from(leadViews).where(and(eq(leadViews.userId, me.id), eq(leadViews.leadId, leadId)));
  const seenAt = view?.seenAt ?? new Date(0);
  const [acts, chs, ns, members, others, camp] = await Promise.all([
    db.select({ a: activities, userName: users.name, userColor: users.color }).from(activities).leftJoin(users, eq(users.id, activities.userId))
      .where(eq(activities.leadId, leadId)).orderBy(desc(activities.createdAt)).limit(100),
    db.select({ c: changes, userName: users.name, userColor: users.color }).from(changes).leftJoin(users, eq(users.id, changes.userId))
      .where(eq(changes.leadId, leadId)).orderBy(desc(changes.createdAt)).limit(200),
    db.select().from(notices).where(eq(notices.leadId, leadId)).orderBy(asc(notices.issueDate)),
    db.select({ id: users.id, name: users.name, color: users.color }).from(users).innerJoin(beatMembers, eq(beatMembers.userId, users.id)).where(eq(beatMembers.beatId, lead.beatId)),
    db.select({ userId: presence.userId, name: users.name, color: users.color }).from(presence).innerJoin(users, eq(users.id, presence.userId))
      .where(and(eq(presence.leadId, leadId), ne(presence.userId, me.id), gt(presence.at, new Date(Date.now() - 60_000)))),
    lead.campaignId ? db.select().from(campaigns).where(eq(campaigns.id, lead.campaignId)) : Promise.resolve([]),
  ]);
  const unseenChanges = chs.filter((x) => x.c.userId !== me.id && x.c.createdAt > seenAt);
  const unseenActs = acts.filter((x) => x.a.userId !== me.id && x.a.createdAt > seenAt);
  return { lead, seenAt: seenAt.toISOString(), activities: acts, changes: chs, unseenChanges, unseenActs, notices: ns, members, others, campaign: camp[0] ?? null };
}

/** Everyone who shares a beat with me (including me): used to pick the area officer printed on notices. */
export async function teamFor(me: Me) {
  if (!me.beatIds.length) return [{ id: me.id, name: me.name, phone: me.phone ?? "" }];
  const rows = await db.selectDistinct({ id: users.id, name: users.name, phone: users.phone }).from(users)
    .innerJoin(beatMembers, eq(beatMembers.userId, users.id)).where(inArray(beatMembers.beatId, me.beatIds));
  const list = rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone ?? "" }));
  if (!list.some((r) => r.id === me.id)) list.unshift({ id: me.id, name: me.name, phone: me.phone ?? "" });
  return list.sort((a, b) => (a.id === me.id ? -1 : b.id === me.id ? 1 : a.name.localeCompare(b.name)));
}

/** Footer defaults for screens that print letters. */
export function footerDefaults(me: Me) {
  const f = defaultFooter(me);
  return { footerName: f.name, footerCell: f.cell, showFooter: me.showFooter };
}

/** Default area officer for my notices: what I set in Settings, else myself. */
export function defaultFooter(me: Me) {
  return { name: me.footerName || me.name, cell: me.footerCell ?? me.phone ?? "" };
}

/**
 * The regional office whose letterhead and dispatch serial a set of businesses uses:
 * taken from each business's beat, so it doesn't matter which officer generates the letters.
 */
export async function officesForLeads(leadIds: number[]) {
  if (!leadIds.length) return [];
  const rows = await db.selectDistinct({ office: schema.offices }).from(leads)
    .innerJoin(schema.beats, eq(schema.beats.id, leads.beatId))
    .innerJoin(schema.offices, eq(schema.offices.id, schema.beats.officeId))
    .where(inArray(leads.id, leadIds));
  return rows.map((r) => r.office);
}

export type FlagOp = "star" | "unstar" | "resolve" | "reopen";

/** Star / resolve one or many leads. Each change is recorded in the lead's history. */
export async function setFlags(me: Me, leadIds: number[], op: FlagOp, note = "") {
  if (!leadIds.length) return 0;
  const rows = (await db.select().from(leads).where(inArray(leads.id, leadIds))).filter((l) => canSeeBeat(me, l.beatId));
  let n = 0;
  for (const l of rows) {
    if (op === "star" || op === "unstar") {
      const v = op === "star";
      if (l.starred === v) continue;
      await db.update(leads).set({ starred: v, updatedAt: new Date(), updatedBy: me.id }).where(eq(leads.id, l.id));
      await db.insert(changes).values({ leadId: l.id, userId: me.id, field: "starred", oldValue: l.starred ? "Yes" : "No", newValue: v ? "Yes" : "No" });
    } else {
      const resolve = op === "resolve";
      if (!!l.resolvedAt === resolve) continue;
      await db.update(leads).set({ resolvedAt: resolve ? new Date() : null, resolvedBy: resolve ? me.id : null, updatedAt: new Date(), updatedBy: me.id }).where(eq(leads.id, l.id));
      await db.insert(changes).values({ leadId: l.id, userId: me.id, field: "resolved", oldValue: resolve ? "No" : "Yes", newValue: resolve ? "Yes" : "No" });
      await db.insert(activities).values({ leadId: l.id, userId: me.id, kind: resolve ? "resolved" : "reopened", outcome: resolve ? "Marked resolved" : "Reopened", note: note.trim() });
    }
    n++;
  }
  return n;
}
