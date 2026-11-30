import "server-only";
import bcrypt from "bcryptjs";
import { asc, eq, inArray, sql } from "drizzle-orm";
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
};

export async function createBatch(me: Me, input: BatchInput) {
  if (input.sign) {
    if (!me.signatureDataUrl) throw new Error("Set up your signature first (Settings → My signature), or generate unsigned.");
    if (me.pinHash && !(input.pin && (await bcrypt.compare(input.pin, me.pinHash)))) throw new Error("PIN is wrong.");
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
  let first: number;
  if (input.firstRef) {
    first = input.firstRef;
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

  const rows = plan.map((p, i) => ({ leadId: p.leadId, batchId: batch.id, type: p.type!, refNo: String(first + i), issueDate: input.issueDate, createdBy: me.id }));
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
  return { batchId: batch.id, count: n, first, last: first + n - 1 };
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
