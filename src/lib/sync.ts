import "server-only";
/**
 * Offline sync, server side.
 *
 * pull: the phone keeps a copy of everything on the officer's beats. The first pull sends it all; later pulls
 *       send only what changed since the cursor (businesses and letters by updated_at, activity by id), plus
 *       counts so the phone can tell it has missed something (a deletion) and ask for a full copy.
 * push: changes made on the phone, possibly offline, replayed in order. Each has an id made on the phone;
 *       client_ops remembers the ones applied, so a change sent twice is applied once.
 * refs: ref numbers held by the phone for issuing notices offline.
 */
import { and, desc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Me } from "./session";
import { canSeeBeat } from "./session";
import { applyPatch, defaultFooter, logActivity, setFlags, type LeadPatch, type LogInput } from "./server";
import { addPastNotice, createBatch, syncNextRef, type BatchInput } from "./notices";
import { letterOf, type LetterKey } from "./constants";

const { leads, notices, activities, campaigns, beats, offices, users, beatMembers, noticeBatches, clientOps, refReservations, directoryImports } = schema;

export type Cursor = { t: string; a: number };
const SLACK_MS = 60_000; // re-send a minute of overlap: concurrent writes can land with slightly older timestamps

/* ------------------------------------------------------------------ pull */

export async function pull(me: Me, cursor: Cursor | null) {
  const now = new Date();
  const beatIds = me.beatIds;
  const since = cursor ? new Date(new Date(cursor.t).getTime() - SLACK_MS) : null;
  if (!beatIds.length) return { cursor: { t: now.toISOString(), a: 0 }, full: !cursor, leads: [], notices: [], activities: [], counts: { leads: 0, notices: 0 }, ...(await reference(me)) };

  const leadRows = await db.select({
    id: leads.id, beatId: leads.beatId, campaignId: leads.campaignId, name: leads.name, address: leads.address, location: leads.location,
    area: leads.area, category: leads.category, contactPerson: leads.contactPerson, phones: leads.phones, businessStarted: leads.businessStarted,
    insuredPersons: leads.insuredPersons, eobiNo: leads.eobiNo, status: leads.status, nextFollowUp: leads.nextFollowUp, followUpNote: leads.followUpNote,
    extra: leads.extra, starred: leads.starred, resolved: sql<boolean>`${leads.resolvedAt} is not null`, rowIndex: leads.rowIndex, updatedAt: leads.updatedAt,
    lat: leads.lat, lng: leads.lng, geo: leads.geo, contacts: leads.contacts,
  }).from(leads).where(and(inArray(leads.beatId, beatIds), since ? gt(leads.updatedAt, since) : undefined));

  const noticeRows = await db.select({
    id: notices.id, leadId: notices.leadId, batchId: notices.batchId, type: notices.type, refNo: notices.refNo, issueDate: notices.issueDate,
    voided: notices.voided, updatedAt: notices.updatedAt,
    signed: sql<boolean>`coalesce(${noticeBatches.signedBy} is not null, false)`, footer: sql<boolean>`coalesce(${noticeBatches.officerName} <> '', false)`,
    signedBy: noticeBatches.signedBy, officerName: sql<string>`coalesce(${noticeBatches.officerName}, '')`, officerCell: sql<string>`coalesce(${noticeBatches.officerCell}, '')`,
  }).from(notices).innerJoin(leads, eq(leads.id, notices.leadId)).leftJoin(noticeBatches, eq(noticeBatches.id, notices.batchId))
    .where(and(inArray(leads.beatId, beatIds), since ? gt(notices.updatedAt, since) : undefined));

  const actRows = await db.select({
    id: activities.id, leadId: activities.leadId, userId: activities.userId, kind: activities.kind, outcome: activities.outcome,
    note: activities.note, meta: activities.meta, at: activities.createdAt,
  }).from(activities).innerJoin(leads, eq(leads.id, activities.leadId))
    .where(and(inArray(leads.beatId, beatIds), ne(activities.kind, "import"), cursor ? gt(activities.id, cursor.a) : undefined))
    .orderBy(activities.id);

  const [counts] = await db.select({
    leads: sql<number>`(select count(*)::int from leads where beat_id in ${sql.raw(`(${beatIds.join(",")})`)})`,
    notices: sql<number>`(select count(*)::int from notices n join leads l on l.id = n.lead_id where l.beat_id in ${sql.raw(`(${beatIds.join(",")})`)})`,
  }).from(sql`(select 1) as one`);

  const maxA = actRows.length ? actRows[actRows.length - 1].id : cursor?.a ?? 0;
  return {
    cursor: { t: now.toISOString(), a: maxA } satisfies Cursor,
    full: !cursor,
    leads: leadRows.map((l) => ({ ...l, updatedAt: l.updatedAt.toISOString() })),
    notices: noticeRows.map((n) => ({ ...n, updatedAt: n.updatedAt.toISOString() })),
    activities: actRows.map((a) => ({
      ...a, at: a.at.toISOString(),
      // only what the screens use
      meta: { categories: Array.isArray(a.meta?.categories) ? a.meta.categories : undefined, noticeId: a.meta?.noticeId, recorded: a.meta?.recorded },
    })),
    counts,
    ...(await reference(me)),
  };
}

/** Small things sent with every pull: lists, beats, regions, team, my settings, held refs, directory versions. */
async function reference(me: Me) {
  const beatIds = me.beatIds;
  const beatRows = beatIds.length ? await db.select({ id: beats.id, name: beats.name, officeId: beats.officeId }).from(beats).where(inArray(beats.id, beatIds)) : [];
  const officeIds = [...new Set(beatRows.map((b) => b.officeId))];
  const [camps, offs, team, held, dirs] = await Promise.all([
    beatIds.length ? db.select({ id: campaigns.id, beatId: campaigns.beatId, name: campaigns.name, fieldDefs: campaigns.fieldDefs, createdAt: campaigns.createdAt }).from(campaigns).where(inArray(campaigns.beatId, beatIds)) : [],
    officeIds.length ? db.select({ id: offices.id, code: offices.code, name: offices.name, addressLines: offices.addressLines, phone: offices.phone, refPrefix: offices.refPrefix, templateSet: offices.templateSet, signatoryDefault: offices.signatoryDefault, nextRef: offices.nextRef }).from(offices).where(inArray(offices.id, officeIds)) : [],
    beatIds.length ? db.selectDistinct({ id: users.id, name: users.name, color: users.color, phone: users.phone }).from(beatMembers).innerJoin(users, eq(users.id, beatMembers.userId)).where(inArray(beatMembers.beatId, beatIds)) : [],
    heldRefs(me),
    officeIds.length ? db.select({ id: directoryImports.id, officeId: directoryImports.officeId, total: directoryImports.total, createdAt: directoryImports.createdAt })
      .from(directoryImports).where(and(inArray(directoryImports.officeId, officeIds), eq(directoryImports.status, "active"))).orderBy(desc(directoryImports.createdAt)) : [],
  ]);
  const f = defaultFooter(me);
  return {
    me: {
      id: me.id, name: me.name, role: me.role, phone: me.phone ?? "", color: me.color,
      signatureDataUrl: me.signatureDataUrl, signatureWidth: me.signatureWidth, signatoryLine: me.signatoryLine,
      showFooter: me.showFooter, footerName: f.name, footerCell: f.cell, waMessage: me.waMessage ?? null,
      // the PIN is checked on the phone for letters signed offline
      pinHash: me.pinRequired ? me.pinHash : null,
    },
    campaigns: camps.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
    beats: beatRows, offices: offs, team, held,
    directories: dirs.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })),
  };
}

/* ------------------------------------------------------------------ directory */

/** One page of a region's directory, as compact rows: [id, name, mainCode, subCode, address, city, ips]. */
export async function directoryPage(me: Me, importId: number, after: number, limit: number) {
  const [imp] = await db.select().from(directoryImports).where(eq(directoryImports.id, importId));
  if (!imp) throw new Error("Directory not found.");
  const officeIds = me.beatIds.length ? (await db.selectDistinct({ id: beats.officeId }).from(beats).where(inArray(beats.id, me.beatIds))).map((b) => b.id) : [];
  if (me.role !== "admin" && !officeIds.includes(imp.officeId)) throw new Error("Not allowed.");
  const e = schema.directoryEntries;
  const rows = await db.select({ id: e.id, name: e.name, mainCode: e.mainCode, subCode: e.subCode, address: e.address, city: e.city, ips: e.ips })
    .from(e).where(and(eq(e.importId, importId), gt(e.id, after))).orderBy(e.id).limit(limit);
  return rows.map((r) => [r.id, r.name, r.mainCode, r.subCode, r.address, r.city, r.ips ?? null] as const);
}

/* ------------------------------------------------------------------ refs held by the phone */

async function heldRefs(me: Me) {
  const rs = await db.select().from(refReservations).where(and(eq(refReservations.userId, me.id), sql`${refReservations.returnedAt} is null`));
  const out = [];
  for (const r of rs) {
    const used = await db.execute<{ n: string }>(sql`
      select (substring(n.ref_no from '([0-9]+)[[:space:]]*$'))::bigint as n from notices n join leads l on l.id = n.lead_id join beats b on b.id = l.beat_id
      where b.office_id = ${r.officeId} and not n.voided and (substring(n.ref_no from '([0-9]+)[[:space:]]*$'))::bigint between ${r.firstRef} and ${r.lastRef}`);
    out.push({ id: r.id, officeId: r.officeId, first: r.firstRef, last: r.lastRef, used: used.rows.map((x) => Number(x.n)), at: r.createdAt.toISOString() });
  }
  return out;
}

/** Take `count` numbers from the region's serial for this phone. */
export async function reserveRefs(me: Me, officeId: number, count: number) {
  const n = Math.min(Math.max(Math.round(count), 1), 100);
  const allowed = me.role === "admin" || (await db.select({ id: beats.id }).from(beats).where(and(eq(beats.officeId, officeId), inArray(beats.id, me.beatIds.length ? me.beatIds : [-1])))).length > 0;
  if (!allowed) throw new Error("Not your region.");
  await syncNextRef(officeId);
  const r = await db.execute<{ next_ref: number }>(sql`update offices set next_ref = next_ref + ${n} where id = ${officeId} returning next_ref`);
  const last = Number(r.rows[0].next_ref) - 1, first = last - n + 1;
  await db.insert(refReservations).values({ userId: me.id, officeId, firstRef: first, lastRef: last });
  return heldRefs(me);
}

/**
 * Give back the unused numbers of a held block. If nothing was issued after it, the serial steps back so the
 * numbers are used by the next letters; otherwise they stay unused (gaps in the register) and the block closes.
 */
export async function returnRefs(me: Me, id: number) {
  const [r] = await db.select().from(refReservations).where(and(eq(refReservations.id, id), eq(refReservations.userId, me.id)));
  if (!r || r.returnedAt) return { held: await heldRefs(me), rolledBack: 0 };
  const used = await db.execute<{ m: string | null }>(sql`
    select max((substring(n.ref_no from '([0-9]+)[[:space:]]*$'))::bigint) as m from notices n join leads l on l.id = n.lead_id join beats b on b.id = l.beat_id
    where b.office_id = ${r.officeId} and not n.voided and (substring(n.ref_no from '([0-9]+)[[:space:]]*$'))::bigint between ${r.firstRef} and ${r.lastRef}`);
  const lastUsed = used.rows[0]?.m ? Number(used.rows[0].m) : r.firstRef - 1;
  const rb = await db.execute<{ next_ref: number }>(sql`update offices set next_ref = ${lastUsed + 1} where id = ${r.officeId} and next_ref = ${r.lastRef + 1} returning next_ref`);
  await db.update(refReservations).set({ returnedAt: new Date(), lastRef: lastUsed }).where(eq(refReservations.id, id));
  return { held: await heldRefs(me), rolledBack: rb.rows.length ? r.lastRef - lastUsed : 0 };
}

/* ------------------------------------------------------------------ push */

export type Op = { id: string; kind: string; at: string; data: Record<string, unknown> };
export type OpResult = { id: string; ok: boolean; result?: Record<string, unknown>; error?: string };

/**
 * Apply the phone's changes in order. Businesses added offline have negative ids until they're created here;
 * later changes to them are pointed at the real id (within this push, or from an earlier push).
 */
export async function push(me: Me, ops: Op[], knownTemp: Record<string, number> = {}): Promise<OpResult[]> {
  const temp = new Map<number, number>(Object.entries(knownTemp).map(([k, v]) => [Number(k), v]));
  const real = async (id: unknown): Promise<number> => {
    const n = Number(id);
    if (n > 0) return n;
    if (temp.has(n)) return temp.get(n)!;
    const [hit] = await db.select({ r: clientOps.result }).from(clientOps)
      .where(and(eq(clientOps.userId, me.id), eq(clientOps.kind, "createLead"), sql`${clientOps.result}->>'tempId' = ${String(n)}`));
    if (hit?.r?.leadId) { temp.set(n, Number(hit.r.leadId)); return Number(hit.r.leadId); }
    throw new Error("That business hasn't been created yet.");
  };
  const out: OpResult[] = [];
  for (const op of ops.slice(0, 200)) {
    const [done] = await db.select().from(clientOps).where(eq(clientOps.id, op.id));
    if (done) {
      if (done.kind === "createLead" && done.result?.tempId) temp.set(Number(done.result.tempId), Number(done.result.leadId));
      out.push({ id: op.id, ok: true, result: done.result });
      continue;
    }
    try {
      const result = await apply(me, op, real);
      await db.insert(clientOps).values({ id: op.id, userId: me.id, kind: op.kind, result }).onConflictDoNothing();
      if (op.kind === "createLead") temp.set(Number(result.tempId), Number(result.leadId));
      out.push({ id: op.id, ok: true, result });
    } catch (e) {
      // not remembered: the phone can fix it and retry, or discard it
      out.push({ id: op.id, ok: false, error: (e as Error).message || "Couldn't save this change." });
    }
  }
  return out;
}

async function apply(me: Me, op: Op, real: (id: unknown) => Promise<number>): Promise<Record<string, unknown>> {
  const d = op.data;
  switch (op.kind) {
    case "log": {
      const input = { ...(d as unknown as LogInput), leadId: await real(d.leadId), clientId: op.id, at: (d.at as string) || op.at };
      const r = await logActivity(me, input);
      return { ...r };
    }
    case "patch": {
      const n = await applyPatch(me, await real(d.leadId), d.patch as LeadPatch);
      return { changed: n };
    }
    case "flags": {
      const ids = await Promise.all((d.leadIds as unknown[]).map(real));
      return { changed: await setFlags(me, ids, d.op as "star" | "unstar" | "resolve" | "reopen", String(d.note ?? "")) };
    }
    case "wa": {
      const { logWhatsAppSendFor } = await import("./whatsapp");
      return await logWhatsAppSendFor(me, { leadId: await real(d.leadId), noticeId: Number(d.noticeId), phone: String(d.phone ?? ""), method: "pdf", savePhone: !!d.savePhone, at: op.at });
    }
    case "record":
    case "issue": {
      const input = d as unknown as BatchInput;
      const leadIds = await Promise.all(input.leadIds.map(real));
      const remap = <T,>(m?: Record<number, T>) => {
        if (!m) return m;
        const o: Record<number, T> = {};
        input.leadIds.forEach((id, i) => { if (m[id] !== undefined) o[leadIds[i]] = m[id]; });
        return o;
      };
      const r = await createBatch(me, { ...input, leadIds, overrides: remap(input.overrides), refs: remap(input.refs), reserved: op.kind === "issue" ? remap(input.reserved) : undefined, recordOnly: op.kind === "record" });
      return { ...r };
    }
    case "pastNotice": {
      await addPastNotice(me, await real(d.leadId), { type: d.type as LetterKey, issueDate: String(d.issueDate), refNo: String(d.refNo) });
      return { ok: true };
    }
    case "createLead": {
      const campaignId = Number(d.campaignId);
      const [camp] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
      if (!camp || !canSeeBeat(me, camp.beatId)) throw new Error("Pick a list for this business.");
      const name = String(d.name ?? "").trim();
      if (name.length < 2) throw new Error("Enter the business name.");
      const s = (k: string) => String(d[k] ?? "").trim();
      const ips = s("insuredPersons") ? Math.max(0, Math.round(Number(d.insuredPersons))) || 0 : null;
      const [l] = await db.insert(leads).values({
        beatId: camp.beatId, campaignId, name, phones: s("phones"), address: s("address"), location: s("location"), area: s("area"),
        contactPerson: s("contactPerson"), insuredPersons: ips, updatedBy: me.id, createdAt: new Date(op.at),
      }).returning();
      await db.insert(activities).values({ leadId: l.id, userId: me.id, kind: "note", note: "Added this business", createdAt: new Date(op.at) });
      return { tempId: Number(d.tempId), leadId: l.id };
    }
    default:
      throw new Error(`Unknown change "${op.kind}".`);
  }
}

export const letterLabel = (t: string) => letterOf(t).label;
