import "server-only";
import { safePdfName } from "./fileName";
import bcrypt from "bcryptjs";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Me } from "./session";
import { canSeeBeat } from "./session";
import { LETTER_ORDER, type LetterKey, letterOf } from "./constants";
import { citations, nextLetter, statusAfterLetter } from "./letters";
import { applyPatch, officesForLeads } from "./server";
import { addDays } from "./dates";
import type { LetterData } from "./pdf/letters";

const { leads, notices, noticeBatches, offices, users, activities } = schema;

export type PlanItem = { leadId: number; name: string; location: string; status: string; type: LetterKey | null; reason?: string };

/** Work out the next letter for each selected lead. `overrides` lets the user force a type per lead. */
export async function planBatch(me: Me, leadIds: number[], overrides: Record<number, LetterKey | "skip"> = {}): Promise<PlanItem[]> {
  if (!leadIds.length) return [];
  const ls = await db.select().from(leads).where(inArray(leads.id, leadIds));
  const ns = await db.select().from(notices).where(inArray(notices.leadId, leadIds));
  return ls.filter((l) => canSeeBeat(me, l.beatId)).map((l) => {
    const auto = l.resolvedAt ? { type: null, reason: "Resolved" } : nextLetter(ns.filter((n) => n.leadId === l.id), l.status);
    const o = overrides[l.id];
    if (o === "skip") return { leadId: l.id, name: l.name, location: l.location, status: l.status, type: null, reason: "Skipped by you" };
    if (o) return { leadId: l.id, name: l.name, location: l.location, status: l.status, type: o };
    return { leadId: l.id, name: l.name, location: l.location, status: l.status, type: auto.type, reason: auto.reason };
  }).sort((a, b) => (a.type ? LETTER_ORDER.indexOf(a.type) : 9) - (b.type ? LETTER_ORDER.indexOf(b.type) : 9) || a.location.localeCompare(b.location) || a.name.localeCompare(b.name));
}

export type BatchInput = {
  leadIds: number[];
  overrides?: Record<number, LetterKey | "skip">;
  issueDate: string;
  officerName: string;
  officerCell: string;
  sign: boolean;
  pin?: string;
  /** Optional manual first ref no.; otherwise the office serial is used. */
  firstRef?: number | null;
  /**
   * Letters already sent on paper: record them (date + each ref no.) without printing,
   * without signing and without using up the office dispatch serial.
   */
  recordOnly?: boolean;
  refs?: Record<number, string>;
  /**
   * Issued offline on a phone: each business's ref no., taken from numbers that phone holds
   * (ref_reservations). The letters were already printed / shared with these numbers, so they are kept as is.
   */
  reserved?: Record<number, number>;
};

/** Record letters that were already sent outside the app. */
async function recordPastLetters(me: Me, input: BatchInput) {
  const plan = (await planBatch(me, input.leadIds, input.overrides)).filter((p) => p.type);
  if (!plan.length) throw new Error("None of the selected businesses is due a letter.");
  const missing = plan.filter((p) => !String(input.refs?.[p.leadId] ?? "").trim());
  if (missing.length) throw new Error(`Enter the ref. no. for ${missing.length === 1 ? missing[0].name : `${missing.length} letters`}.`);
  const rows = plan.map((p) => ({ leadId: p.leadId, batchId: null, type: p.type!, refNo: String(input.refs![p.leadId]).trim(), issueDate: input.issueDate, createdBy: me.id }));
  const made = await db.insert(notices).values(rows).returning({ id: notices.id });
  await db.insert(activities).values(rows.map((r) => ({
    leadId: r.leadId, userId: me.id, kind: "notice", outcome: letterOf(r.type).label,
    note: `Ref ${r.refNo} · ${r.issueDate.split("-").reverse().join("/")} · recorded (already sent on paper)`, meta: { refNo: r.refNo, type: r.type, recorded: true },
  })));
  for (const p of plan) {
    await applyPatch(me, p.leadId, { status: statusAfterLetter(p.status, p.type!), nextFollowUp: addDays(input.issueDate, letterOf(p.type!).replyDays) });
  }
  await syncForLeads(plan.map((p) => p.leadId)); // the next issued letter continues after these refs
  return { batchId: 0, count: rows.length, first: Number(rows[0].refNo) || 0, last: Number(rows[rows.length - 1].refNo) || 0, recorded: true, ids: made.map((m) => m.id) };
}

/** Change the issue date of a batch (all its letters). Follow-ups move with it. */
export async function changeBatchDate(me: Me, batchId: number, issueDate: string) {
  const [b] = await db.select().from(noticeBatches).where(eq(noticeBatches.id, batchId));
  if (!b || b.voidedAt) throw new Error("Batch not found.");
  if (b.beatId && !canSeeBeat(me, b.beatId)) throw new Error("Not allowed.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) throw new Error("Pick a valid date.");
  if (b.issueDate === issueDate) return 0;
  const ns = await db.select().from(notices).where(eq(notices.batchId, batchId));
  await db.update(noticeBatches).set({ issueDate }).where(eq(noticeBatches.id, batchId));
  await db.update(notices).set({ issueDate, updatedAt: new Date() }).where(eq(notices.batchId, batchId));
  for (const n of ns) {
    await applyPatch(me, n.leadId, { nextFollowUp: addDays(issueDate, letterOf(n.type).replyDays) });
    await db.insert(activities).values({ leadId: n.leadId, userId: me.id, kind: "notice", outcome: "Date changed",
      note: `${letterOf(n.type).label}, Ref ${n.refNo}: date changed from ${b.issueDate.split("-").reverse().join("/")} to ${issueDate.split("-").reverse().join("/")}` });
  }
  return ns.length;
}

/** Number at the end of a ref ("EOBI/…/7101" or "7101" → 7101). */
const refNum = (r: string) => { const m = String(r ?? "").match(/(\d+)\s*$/); return m ? Number(m[1]) : null; };

/** The highest ref number already used in a region: letters issued here and letters recorded from paper. */
export async function maxRefUsed(officeId: number) {
  const r = await db.execute<{ m: string | null }>(sql`
    select max((substring(n.ref_no from '([0-9]+)[[:space:]]*$'))::bigint) as m
    from notices n join leads l on l.id = n.lead_id join beats b on b.id = l.beat_id
    where b.office_id = ${officeId} and not n.voided`);
  return Number(r.rows[0]?.m ?? 0) || 0;
}

/** Keep the region's dispatch serial past every ref already used; returns the next free number. */
export async function syncNextRef(officeId: number) {
  const m = await maxRefUsed(officeId);
  if (m) await db.execute(sql`update offices set next_ref = greatest(next_ref, ${m + 1}) where id = ${officeId}`);
  const [o] = await db.select({ n: offices.nextRef }).from(offices).where(eq(offices.id, officeId));
  return o?.n ?? 1;
}

/** After letters are recorded or corrected by hand, move each affected region's serial past them. */
async function syncForLeads(leadIds: number[]) {
  for (const o of await officesForLeads(leadIds)) await syncNextRef(o.id);
}

export async function createBatch(me: Me, input: BatchInput) {
  if (input.recordOnly) return recordPastLetters(me, input);
  if (input.sign) {
    if (!me.signatureDataUrl) throw new Error("Set up your signature first (Settings → My signature), or generate unsigned.");
    // (letters issued offline had the PIN checked on the phone when they were made)
    if (!input.reserved && me.pinHash && me.pinRequired && !(input.pin && (await bcrypt.compare(input.pin, me.pinHash)))) throw new Error("PIN is wrong.");
  }
  const plan = (await planBatch(me, input.leadIds, input.overrides)).filter((p) => p.type);
  if (!plan.length) throw new Error("None of the selected businesses is due a letter.");
  const n = plan.length;

  // Letterhead and serial come from the businesses' region (via their beat).
  const regions = await officesForLeads(plan.map((p) => p.leadId));
  if (regions.length !== 1) throw new Error("These businesses are in different regions. Generate each region's letters as a separate batch.");
  const officeId = regions[0].id;

  // Reserve n reference numbers atomically from the shared office serial,
  // so two officers generating at the same time never get the same number.
  // First move the serial past any ref already used (e.g. letters recorded from paper).
  await syncNextRef(officeId);
  let first: number;
  let refFor: ((leadId: number, i: number) => string) | null = null;
  if (input.reserved) {
    // offline issue: every ref must be one this officer holds for this region, and not already used
    const want = plan.map((p) => ({ p, ref: Number(input.reserved![p.leadId]) }));
    const bad = want.find((w) => !Number.isInteger(w.ref) || w.ref <= 0);
    if (bad) throw new Error(`No ref. no. for ${bad.p.name}.`);
    const held = await db.select().from(schema.refReservations).where(and(eq(schema.refReservations.userId, me.id), eq(schema.refReservations.officeId, officeId)));
    const notHeld = want.find((w) => !held.some((h) => w.ref >= h.firstRef && w.ref <= h.lastRef));
    if (notHeld) throw new Error(`Ref ${notHeld.ref} isn't one of the numbers held by your phone for this region.`);
    for (const w of want) {
      const clash = await db.execute<{ ref_no: string; name: string }>(sql`
        select n.ref_no, l.name from notices n join leads l on l.id = n.lead_id join beats b on b.id = l.beat_id
        where b.office_id = ${officeId} and not n.voided and (substring(n.ref_no from '([0-9]+)[[:space:]]*$'))::bigint = ${w.ref} limit 1`);
      if (clash.rows[0]) throw new Error(`Ref ${w.ref} is already used (${clash.rows[0].name}).`);
    }
    first = Math.min(...want.map((w) => w.ref));
    refFor = (leadId) => String(input.reserved![leadId]);
  } else if (input.firstRef) {
    first = input.firstRef;
    // a starting number typed by hand must not reuse a ref already given to a letter in this region
    const clash = await db.execute<{ ref_no: string; name: string }>(sql`
      select n.ref_no, l.name from notices n join leads l on l.id = n.lead_id join beats b on b.id = l.beat_id
      where b.office_id = ${officeId} and not n.voided
        and (substring(n.ref_no from '([0-9]+)[[:space:]]*$'))::bigint between ${first} and ${first + n - 1} limit 1`);
    if (clash.rows[0]) throw new Error(`Ref ${clash.rows[0].ref_no} is already used (${clash.rows[0].name}). Start from ${await syncNextRef(officeId)} or a number not used yet.`);
    await db.execute(sql`update offices set next_ref = greatest(next_ref, ${first + n}) where id = ${officeId}`);
  } else {
    const r = await db.execute<{ next_ref: number }>(sql`update offices set next_ref = next_ref + ${n} where id = ${officeId} returning next_ref`);
    first = Number(r.rows[0].next_ref) - n;
  }

  const lead0 = await db.select({ beatId: leads.beatId }).from(leads).where(eq(leads.id, plan[0].leadId));
  const [batch] = await db.insert(noticeBatches).values({
    officeId, beatId: lead0[0]?.beatId ?? null, createdBy: me.id, issueDate: input.issueDate,
    officerName: input.officerName, officerCell: input.officerCell, signedBy: input.sign ? me.id : null,
  }).returning();

  const rows = plan.map((p, i) => ({ leadId: p.leadId, batchId: batch.id, type: p.type!, refNo: refFor ? refFor(p.leadId, i) : String(first + i), issueDate: input.issueDate, createdBy: me.id }));
  await db.insert(notices).values(rows);
  await db.insert(activities).values(rows.map((r) => ({
    leadId: r.leadId, userId: me.id, kind: "notice", outcome: letterOf(r.type).label,
    note: `Ref ${r.refNo} · ${r.issueDate.split("-").reverse().join("/")}`, meta: { batchId: batch.id, refNo: r.refNo, type: r.type },
  })));
  for (const p of plan) {
    await applyPatch(me, p.leadId, {
      status: statusAfterLetter(p.status, p.type!),
      nextFollowUp: addDays(input.issueDate, letterOf(p.type!).replyDays),
    });
  }
  const nums = rows.map((r) => Number(r.refNo));
  return { batchId: batch.id, count: n, first: Math.min(...nums), last: Math.max(...nums) };
}

/** Everything needed to print a batch. */
export async function batchLetters(me: Me, batchId: number): Promise<{ letters: LetterData[]; batch: typeof noticeBatches.$inferSelect; rows: { refNo: string; type: string; name: string; address: string; issueDate: string; location: string }[] }> {
  const [batch] = await db.select().from(noticeBatches).where(eq(noticeBatches.id, batchId));
  if (!batch) throw new Error("Batch not found");
  if (batch.beatId && !canSeeBeat(me, batch.beatId)) throw new Error("Not allowed");
  const [office] = await db.select().from(offices).where(eq(offices.id, batch.officeId));
  const signer = batch.signedBy ? (await db.select().from(users).where(eq(users.id, batch.signedBy)))[0] : null;
  const creator = (await db.select().from(users).where(eq(users.id, batch.createdBy)))[0];
  const ns = await db.select({ n: notices, l: leads }).from(notices).innerJoin(leads, eq(leads.id, notices.leadId))
    .where(eq(notices.batchId, batchId)).orderBy(asc(notices.id));
  const leadIds = ns.map((x) => x.l.id);
  const history = leadIds.length ? await db.select().from(notices).where(inArray(notices.leadId, leadIds)) : [];
  const letters: LetterData[] = ns.map(({ n, l }) => ({
    type: n.type as LetterKey, refNo: n.refNo, issueDate: n.issueDate,
    firmName: l.name, firmAddress: l.address, eobiNo: l.eobiNo || undefined,
    // cite only letters issued before this one (and not from this same batch)
    cites: citations(history.filter((h) => h.leadId === l.id && h.id !== n.id && h.issueDate <= n.issueDate && !h.voided), n.type as LetterKey),
    office: { name: office.name, addressLines: office.addressLines, phone: office.phone, refPrefix: office.refPrefix, templateSet: office.templateSet },
    signature: signer ? { dataUrl: signer.signatureDataUrl, width: signer.signatureWidth, line: signer.signatoryLine } : { dataUrl: null, width: 150, line: creator?.signatoryLine || office.signatoryDefault },
    // the area officer is chosen per batch; an empty name means "no footer"
    footer: batch.officerName ? { officerName: batch.officerName, officerCell: batch.officerCell } : null,
  }));
  return { letters, batch, rows: ns.map(({ n, l }) => ({ refNo: n.refNo, type: n.type, name: l.name, address: l.address, issueDate: n.issueDate, location: l.location })) };
}

/**
 * One letter, rebuilt exactly as it was issued (same ref no., date, signature, footer and citations).
 * Letters back-filled from paper records have no batch: they use the region's letterhead, unsigned.
 * No permission check here: callers check access first.
 */
export async function noticeLetter(noticeId: number) {
  const [row] = await db.select({ n: notices, l: leads }).from(notices).innerJoin(leads, eq(leads.id, notices.leadId)).where(eq(notices.id, noticeId));
  if (!row || row.n.voided) return null;
  const { n, l } = row;
  const [batch] = n.batchId ? await db.select().from(noticeBatches).where(eq(noticeBatches.id, n.batchId)) : [];
  const [beat] = await db.select().from(schema.beats).where(eq(schema.beats.id, l.beatId));
  const officeId = batch?.officeId ?? beat?.officeId;
  const [office] = officeId ? await db.select().from(offices).where(eq(offices.id, officeId)) : [];
  if (!office) return null;
  const signer = batch?.signedBy ? (await db.select().from(users).where(eq(users.id, batch.signedBy)))[0] : null;
  const history = await db.select().from(notices).where(eq(notices.leadId, l.id));
  const letter: LetterData = {
    type: n.type as LetterKey, refNo: n.refNo, issueDate: n.issueDate,
    firmName: l.name, firmAddress: l.address, eobiNo: l.eobiNo || undefined,
    cites: citations(history.filter((h) => h.id !== n.id && h.issueDate <= n.issueDate && !h.voided), n.type as LetterKey),
    office: { name: office.name, addressLines: office.addressLines, phone: office.phone, refPrefix: office.refPrefix, templateSet: office.templateSet },
    signature: signer ? { dataUrl: signer.signatureDataUrl, width: signer.signatureWidth, line: signer.signatoryLine } : { dataUrl: null, width: 150, line: office.signatoryDefault },
    footer: batch?.officerName ? { officerName: batch.officerName, officerCell: batch.officerCell } : null,
  };
  return { letter, notice: n, lead: l, office, batch: batch ?? null };
}

/**
 * Many sent letters at once, for reprinting: a handful of queries in total instead of six per letter.
 * Keeps the order given; skips cancelled letters and ones without a region.
 */
export async function noticeLetters(ids: number[]) {
  if (!ids.length) return [];
  const rows = await db.select({ n: notices, l: leads }).from(notices).innerJoin(leads, eq(leads.id, notices.leadId)).where(inArray(notices.id, ids));
  const live = rows.filter((r) => !r.n.voided);
  const uniq = <T,>(xs: T[]) => [...new Set(xs)];
  const batchIds = uniq(live.map((r) => r.n.batchId).filter((x): x is number => !!x));
  const beatIds = uniq(live.map((r) => r.l.beatId));
  const leadIds = uniq(live.map((r) => r.l.id));
  const [batches, beats, history] = await Promise.all([
    batchIds.length ? db.select().from(noticeBatches).where(inArray(noticeBatches.id, batchIds)) : Promise.resolve([]),
    beatIds.length ? db.select().from(schema.beats).where(inArray(schema.beats.id, beatIds)) : Promise.resolve([]),
    leadIds.length ? db.select().from(notices).where(inArray(notices.leadId, leadIds)) : Promise.resolve([]),
  ]);
  const batchBy = new Map(batches.map((b) => [b.id, b])), beatBy = new Map(beats.map((b) => [b.id, b]));
  const officeIds = uniq([...batches.map((b) => b.officeId), ...beats.map((b) => b.officeId)].filter((x): x is number => !!x));
  const signerIds = uniq(batches.map((b) => b.signedBy).filter((x): x is number => !!x));
  const [offs, signers] = await Promise.all([
    officeIds.length ? db.select().from(offices).where(inArray(offices.id, officeIds)) : Promise.resolve([]),
    signerIds.length ? db.select().from(users).where(inArray(users.id, signerIds)) : Promise.resolve([]),
  ]);
  const officeBy = new Map(offs.map((o) => [o.id, o])), signerBy = new Map(signers.map((u) => [u.id, u]));
  const histBy = new Map<number, typeof history>();
  for (const h of history) histBy.set(h.leadId, [...(histBy.get(h.leadId) ?? []), h]);
  const byId = new Map(live.map((r) => [r.n.id, r]));
  const out: { letter: LetterData; lead: typeof leads.$inferSelect }[] = [];
  for (const id of ids) {
    const r = byId.get(id); if (!r) continue;
    const { n, l } = r;
    const batch = n.batchId ? batchBy.get(n.batchId) : undefined;
    const office = officeBy.get(batch?.officeId ?? beatBy.get(l.beatId)?.officeId ?? -1);
    if (!office) continue;
    const signer = batch?.signedBy ? signerBy.get(batch.signedBy) : undefined;
    out.push({ lead: l, letter: {
      type: n.type as LetterKey, refNo: n.refNo, issueDate: n.issueDate,
      firmName: l.name, firmAddress: l.address, eobiNo: l.eobiNo || undefined,
      cites: citations((histBy.get(l.id) ?? []).filter((h) => h.id !== n.id && h.issueDate <= n.issueDate && !h.voided), n.type as LetterKey),
      office: { name: office.name, addressLines: office.addressLines, phone: office.phone, refPrefix: office.refPrefix, templateSet: office.templateSet },
      signature: signer ? { dataUrl: signer.signatureDataUrl, width: signer.signatureWidth, line: signer.signatoryLine } : { dataUrl: null, width: 150, line: office.signatoryDefault },
      footer: batch?.officerName ? { officerName: batch.officerName, officerCell: batch.officerCell } : null,
    } });
  }
  return out;
}

/**
 * For reprints: a letter with no signature on record (recorded from paper, or printed unsigned) gets the
 * officer's own signature and signatory line. Letters already signed keep the original signer.
 */
export function signIfUnsigned(letter: LetterData, me: Me): LetterData {
  if (letter.signature?.dataUrl || !me.signatureDataUrl) return letter;
  return { ...letter, signature: { dataUrl: me.signatureDataUrl, width: me.signatureWidth, line: me.signatoryLine || letter.signature?.line || "" } };
}

/**
 * Reprint choices from the query string (?sign=1&fn=Name&fc=Cell), applied to letters that have no
 * signature / area officer on record. Letters that already have them keep the originals.
 */
export function reprintFill(params: URLSearchParams, me: Me) {
  const sign = params.get("sign") === "1";
  const fn = (params.get("fn") ?? "").trim().slice(0, 80), fc = (params.get("fc") ?? "").trim().slice(0, 40);
  return (letter: LetterData): LetterData => {
    let l = sign ? signIfUnsigned(letter, me) : letter;
    if (fn && !l.footer?.officerName) l = { ...l, footer: { officerName: fn, officerCell: fc } };
    return l;
  };
}

/** File name a recipient sees, e.g. "EOBI Show Cause Notice 6975 - Zufta Travel.pdf". */
export function noticeFileName(type: string, refNo: string, firm: string) {
  const label = letterOf(type)?.label ?? "Notice";
  return safePdfName(`EOBI ${label} ${refNo} - ${firm}`);
}

/* ---------- single-letter edits ---------- */

const fmt = (iso: string) => iso.split("-").reverse().join("/");

async function leadForNotice(me: Me, noticeId: number) {
  const [row] = await db.select({ n: notices, l: leads }).from(notices).innerJoin(leads, eq(leads.id, notices.leadId)).where(eq(notices.id, noticeId));
  if (!row || row.n.voided || !canSeeBeat(me, row.l.beatId)) throw new Error("Letter not found.");
  return row;
}

/** After the chain changes, the follow-up follows the latest letter. */
export async function refreshFollowUp(me: Me, leadId: number) {
  const ns = (await db.select().from(notices).where(eq(notices.leadId, leadId))).filter((x) => !x.voided).sort((a, b) => a.issueDate.localeCompare(b.issueDate) || a.id - b.id);
  const last = ns[ns.length - 1];
  if (last) await applyPatch(me, leadId, { nextFollowUp: addDays(last.issueDate, letterOf(last.type).replyDays) });
  return ns;
}

/** Change one letter's date and/or ref. no. (e.g. to back-date it). */
export async function editNotice(me: Me, noticeId: number, input: { issueDate: string; refNo: string }) {
  const { n } = await leadForNotice(me, noticeId);
  const issueDate = input.issueDate.trim(), refNo = input.refNo.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) throw new Error("Pick a valid date.");
  if (!refNo) throw new Error("Enter the ref. no.");
  if (issueDate === n.issueDate && refNo === n.refNo) return;
  await db.update(notices).set({ issueDate, refNo, updatedAt: new Date() }).where(eq(notices.id, noticeId));
  await db.insert(schema.changes).values({
    leadId: n.leadId, userId: me.id, field: "letter",
    oldValue: `${letterOf(n.type).label} ${n.refNo} · ${fmt(n.issueDate)}`, newValue: `${letterOf(n.type).label} ${refNo} · ${fmt(issueDate)}`,
  });
  await refreshFollowUp(me, n.leadId);
  await syncForLeads([n.leadId]);
}

/** Remove a letter recorded by mistake. The status steps back to the latest remaining letter. */
export async function removeNotice(me: Me, noticeId: number) {
  const { n, l } = await leadForNotice(me, noticeId);
  await db.update(notices).set({ voided: true, updatedAt: new Date() }).where(eq(notices.id, noticeId));
  await db.insert(schema.changes).values({ leadId: n.leadId, userId: me.id, field: "letter", oldValue: `${letterOf(n.type).label} ${n.refNo} · ${fmt(n.issueDate)}`, newValue: "Removed" });
  const remaining = await refreshFollowUp(me, n.leadId);
  if (l.status === n.type) {
    const top = [...remaining].sort((a, b) => LETTER_ORDER.indexOf(a.type as LetterKey) - LETTER_ORDER.indexOf(b.type as LetterKey)).pop();
    await applyPatch(me, n.leadId, { status: top ? top.type : "contacted", ...(remaining.length ? {} : { nextFollowUp: null }) });
  }
}

/** Record one letter that was sent outside the app (fills a "Not sent" step in the chain). */
export async function addPastNotice(me: Me, leadId: number, input: { type: LetterKey; issueDate: string; refNo: string }) {
  const [l] = await db.select().from(leads).where(eq(leads.id, leadId));
  if (!l || !canSeeBeat(me, l.beatId)) throw new Error("Business not found.");
  if (!LETTER_ORDER.includes(input.type)) throw new Error("Unknown letter.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.issueDate)) throw new Error("Pick a valid date.");
  if (!input.refNo.trim()) throw new Error("Enter the ref. no.");
  await db.insert(notices).values({ leadId, type: input.type, refNo: input.refNo.trim(), issueDate: input.issueDate, createdBy: me.id });
  await db.insert(activities).values({ leadId, userId: me.id, kind: "notice", outcome: letterOf(input.type).label,
    note: `Ref ${input.refNo.trim()} · ${fmt(input.issueDate)} · recorded (already sent on paper)`, meta: { refNo: input.refNo.trim(), type: input.type, recorded: true } });
  await applyPatch(me, leadId, { status: statusAfterLetter(l.status, input.type) });
  await refreshFollowUp(me, leadId);
  await syncForLeads([leadId]);
}
