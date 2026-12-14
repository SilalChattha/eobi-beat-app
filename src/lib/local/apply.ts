"use client";
/**
 * Apply a change to the phone's copy straight away, the same way the server will, so every screen shows it
 * before it's synced. When the server's version arrives in a later pull it replaces these records.
 */
import { localDb, type LActivity, type LLead, type LNotice, type LOp } from "./db";
import { letterOf, type LetterKey } from "@/lib/constants";
import { statusAfterLetter } from "@/lib/letters";
import { addDays } from "@/lib/dates";
import { cleanContacts, contactsOf, personLabel, summaryOf, withPerson } from "@/lib/contacts";

let tempSeq = -1;
/** A negative id not yet used on this phone (for records made before the server has them). */
export async function tempId(store: "leads" | "notices" | "activities") {
  const db = await localDb();
  const first = await db.transaction(store).store.openCursor(); // lowest key first
  const low = first ? Number(first.key) : 0;
  tempSeq = Math.min(tempSeq, low - 1, -1);
  return tempSeq--;
}

type Patch = Record<string, unknown>;
const FIELDS = ["name", "address", "location", "area", "category", "contactPerson", "phones", "businessStarted", "insuredPersons", "eobiNo", "status", "nextFollowUp", "followUpNote"];

async function patchLead(leadId: number, p: Patch, op: LOp) {
  const db = await localDb();
  const l = await db.get("leads", leadId);
  if (!l) return;
  const next: LLead = { ...l, updatedAt: op.at };
  for (const k of FIELDS) if (k in p) (next as Record<string, unknown>)[k] = p[k] === "" && (k === "nextFollowUp" || k === "businessStarted") ? null : p[k];
  if (p.extra && typeof p.extra === "object") next.extra = { ...l.extra, ...(p.extra as Record<string, string>) };
  if (Array.isArray(p.contacts)) { next.contacts = cleanContacts(p.contacts); Object.assign(next, summaryOf(next.contacts)); }
  await db.put("leads", next);
}

async function addActivity(a: Omit<LActivity, "id">) {
  const db = await localDb();
  await db.put("activities", { ...a, id: await tempId("activities") });
}

export async function applyLocal(op: LOp, meId: number) {
  const d = op.data as Record<string, unknown>;
  const db = await localDb();
  switch (op.kind) {
    case "log": {
      const leadId = Number(d.leadId);
      const cats = (d.categories as string[] | undefined) ?? [];
      const metName = (d.contact as { name?: string; designation?: string } | null | undefined)?.name?.trim();
      await addActivity({ leadId, userId: meId, kind: String(d.kind), outcome: cats.length ? cats.join(" · ") : String(d.outcome ?? ""), note: metName ? `Met ${personLabel({ name: metName, designation: (d.contact as { designation?: string }).designation ?? "" })}.${d.note ? ` ${String(d.note)}` : ""}` : String(d.note ?? ""), meta: cats.length ? { categories: cats } : {}, at: String(d.at || op.at), op: op.id });
      const p: Patch = {};
      if (d.status) p.status = d.status;
      if (d.followUp !== undefined) p.nextFollowUp = d.followUp;
      if (d.insuredPersons !== undefined && d.insuredPersons !== null) p.insuredPersons = d.insuredPersons;
      if (typeof d.contactPerson === "string" && d.contactPerson.trim()) p.contactPerson = d.contactPerson.trim();
      if (typeof d.phones === "string") p.phones = d.phones.trim();
      if (d.businessStarted !== undefined) p.businessStarted = d.businessStarted;
      const met = d.contact as { name?: string; designation?: string; phone?: string } | null | undefined;
      if (met?.name?.trim()) {
        const l = await db.get("leads", leadId);
        if (l) { p.contacts = withPerson(contactsOf(l), { name: met.name, designation: met.designation, phone: met.phone }); delete p.contactPerson; delete p.phones; }
      }
      if (Object.keys(p).length) await patchLead(leadId, p, op);
      return [leadId];
    }
    case "patch": {
      await patchLead(Number(d.leadId), d.patch as Patch, op);
      return [Number(d.leadId)];
    }
    case "flags": {
      const ids = (d.leadIds as number[]).map(Number);
      for (const id of ids) {
        const l = await db.get("leads", id);
        if (!l) continue;
        const f = String(d.op);
        await db.put("leads", { ...l, starred: f === "star" ? true : f === "unstar" ? false : l.starred, resolved: f === "resolve" ? true : f === "reopen" ? false : l.resolved, updatedAt: op.at });
        if (f === "resolve" || f === "reopen") await addActivity({ leadId: id, userId: meId, kind: f === "resolve" ? "resolved" : "reopened", outcome: "", note: String(d.note ?? ""), meta: {}, at: op.at, op: op.id });
      }
      return ids;
    }
    case "wa": {
      const leadId = Number(d.leadId);
      const n = await db.get("notices", Number(d.noticeId));
      await addActivity({ leadId, userId: meId, kind: "whatsapp", outcome: "Notice sent on WhatsApp", note: `${n ? letterOf(n.type)?.label : "Notice"}${n ? `, Ref ${n.refNo}` : ""}: PDF sent to ${d.phone}`, meta: { noticeId: Number(d.noticeId) }, at: op.at, op: op.id });
      if (d.savePhone && typeof d.phone === "string" && d.phone) {
        const l = await db.get("leads", leadId);
        if (l && !l.phones.replace(/\D/g, "").includes(d.phone.replace(/\D/g, "").slice(-10))) await patchLead(leadId, { phones: [l.phones, d.phone].filter(Boolean).join(", ") }, op);
      }
      return [leadId];
    }
    case "record":
    case "issue": {
      // the phone already worked out which letter each business gets (overrides), and its ref no.
      const ids = (d.leadIds as number[]).map(Number);
      const types = (d.overrides ?? {}) as Record<number, LetterKey>;
      const refs = (op.kind === "issue" ? d.reserved : d.refs) as Record<number, string | number>;
      const date = String(d.issueDate);
      for (const id of ids) {
        const type = types[id]; if (!type) continue;
        const l = await db.get("leads", id); if (!l) continue;
        const n: LNotice = { id: await tempId("notices"), leadId: id, batchId: op.kind === "issue" ? -1 : null, type, refNo: String(refs?.[id] ?? ""), issueDate: date, voided: false,
          signed: op.kind === "issue" && !!d.sign, footer: op.kind === "issue" && !!d.officerName, updatedAt: op.at, op: op.id };
        await db.put("notices", n);
        await addActivity({ leadId: id, userId: meId, kind: "notice", outcome: letterOf(type).label, note: `Ref ${n.refNo} · ${date.split("-").reverse().join("/")}${op.kind === "record" ? " · recorded (already sent on paper)" : " · issued offline"}`, meta: {}, at: op.at, op: op.id });
        await patchLead(id, { status: statusAfterLetter(l.status, type), nextFollowUp: addDays(date, letterOf(type).replyDays) }, op);
      }
      return ids;
    }
    case "createLead": {
      const id = Number(d.tempId);
      const s = (k: string) => String(d[k] ?? "").trim();
      const camp = await db.get("campaigns", Number(d.campaignId));
      await db.put("leads", {
        id, beatId: camp?.beatId ?? 0, campaignId: Number(d.campaignId), name: s("name"), address: s("address"), location: s("location"), area: s("area"),
        category: "", contactPerson: s("contactPerson"), phones: s("phones"), businessStarted: null, insuredPersons: s("insuredPersons") ? Number(d.insuredPersons) : null,
        eobiNo: "", status: "not_visited", nextFollowUp: null, followUpNote: "", extra: {}, starred: false, resolved: false, rowIndex: 0, updatedAt: op.at, op: op.id,
      });
      await addActivity({ leadId: id, userId: meId, kind: "note", outcome: "", note: "Added this business", meta: {}, at: op.at, op: op.id });
      return [id];
    }
  }
  return [];
}
