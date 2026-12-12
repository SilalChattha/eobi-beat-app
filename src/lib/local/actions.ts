"use client";
/**
 * Saving changes, online or not. Every change:
 *   1. is applied to the phone's copy at once (screens show it straight away),
 *   2. is queued with an id made here (so it can never be saved twice),
 *   3. is sent right away if a connection works, otherwise when one does.
 * `save` waits a few seconds for the server, so online screens can refresh with the server's answer; offline it
 * returns at once with queued: true.
 */
import { getMeta, localDb, setMeta, type LOp } from "./db";
import { applyLocal, tempId } from "./apply";
import { countOps, syncNow, syncSoon } from "./sync";
import { getSync, localChanged } from "./status";
import type { LogInput, LeadPatch } from "@/lib/server";
import type { BatchInput } from "@/lib/notices";

export type SaveResult = { saved: boolean; queued: boolean; error?: string; result?: Record<string, unknown>; opId: string };

const newId = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).toString();

async function enqueue(kind: string, data: Record<string, unknown>, label: string, leadId?: number): Promise<LOp> {
  const meta = await getMeta();
  const op: LOp = { id: newId(), seq: meta.seq + 1, kind, at: new Date().toISOString(), data, status: "waiting", tries: 0, label, leadId };
  await setMeta({ seq: op.seq });
  const db = await localDb();
  await db.put("ops", op);
  // apply to the phone's copy (if there is one yet)
  let touched: number[] = [];
  if (meta.me) { try { touched = await applyLocal(op, meta.me.id); } catch { /* the server copy will arrive anyway */ } }
  await countOps();
  localChanged(touched);
  return op;
}

/** Wait (up to `ms`) for this change to be answered by the server. */
function settled(opId: string, ms: number): Promise<{ result?: Record<string, unknown>; error?: string } | null> {
  return new Promise((resolve) => {
    const done = (e: Event) => {
      const d = (e as CustomEvent).detail as { id: string; result?: Record<string, unknown>; error?: string };
      if (d.id !== opId) return;
      cleanup(); resolve(d);
    };
    const t = setTimeout(() => { cleanup(); resolve(null); }, ms);
    const cleanup = () => { clearTimeout(t); window.removeEventListener("beat-op-done", done); };
    window.addEventListener("beat-op-done", done);
  });
}

async function save(kind: string, data: Record<string, unknown>, label: string, leadId?: number, wait = 5000): Promise<SaveResult> {
  const op = await enqueue(kind, data, label, leadId);
  // known to be offline: don't make them wait; it goes as soon as a connection works
  if (!getSync().online) { syncSoon(); return { saved: false, queued: true, opId: op.id }; }
  const answer = settled(op.id, wait);
  void syncNow();
  syncSoon(1500); // also ask the service worker, in case the app is closed before it's sent
  const r = await answer;
  if (!r) return { saved: false, queued: true, opId: op.id };
  if (r.error) return { saved: false, queued: false, error: r.error, opId: op.id };
  return { saved: true, queued: false, result: r.result, opId: op.id };
}

/* ------------------------------------------------------------------ the changes */

export const saveLog = (input: LogInput) =>
  save("log", { ...input, at: input.at ?? new Date().toISOString() } as unknown as Record<string, unknown>, logLabel(input.kind), input.leadId);

export const savePatch = (leadId: number, patch: LeadPatch, what = "Details") =>
  save("patch", { leadId, patch }, `${what} changed`, leadId);

export const saveFlags = (leadIds: number[], op: "star" | "unstar" | "resolve" | "reopen", note = "") =>
  save("flags", { leadIds, op, note }, { star: "Starred", unstar: "Unstarred", resolve: "Resolved", reopen: "Reopened" }[op] + (leadIds.length > 1 ? ` ${leadIds.length} businesses` : ""), leadIds.length === 1 ? leadIds[0] : undefined);

export const saveWhatsAppSend = (input: { leadId: number; noticeId: number; phone: string; savePhone: boolean }) =>
  save("wa", input, "Notice sent on WhatsApp", input.leadId);

export const saveRecordedLetters = (input: BatchInput) =>
  save("record", input as unknown as Record<string, unknown>, `${input.leadIds.length} letter${input.leadIds.length === 1 ? "" : "s"} recorded`, input.leadIds.length === 1 ? input.leadIds[0] : undefined, 20000);

/** Notices issued offline with refs held by this phone (the PDFs were made on the phone). */
export const saveOfflineIssue = (input: BatchInput) =>
  save("issue", input as unknown as Record<string, unknown>, `${input.leadIds.length} notice${input.leadIds.length === 1 ? "" : "s"} issued offline`, input.leadIds.length === 1 ? input.leadIds[0] : undefined, 20000);

/** A business added in the field. It gets a temporary (negative) id until the server creates it. */
export async function saveNewLead(input: { campaignId: number; name: string; phones?: string; address?: string; location?: string; area?: string; contactPerson?: string; insuredPersons?: string }) {
  const id = await tempId("leads");
  const r = await save("createLead", { ...input, tempId: id }, `Added ${input.name}`, id);
  const meta = await getMeta();
  return { ...r, leadId: (r.result?.leadId as number | undefined) ?? meta.temp[String(id)] ?? id };
}

function logLabel(kind: string) {
  return ({ visit: "Visit", visit_in: "Office visit", call_out: "Call", call_in: "Call from them", whatsapp: "WhatsApp", info: "Info received", note: "Note" } as Record<string, string>)[kind] ?? "Update";
}

/* ------------------------------------------------------------------ the queue, for the sync sheet */

export async function listOps(): Promise<LOp[]> {
  const db = await localDb();
  return db.getAllFromIndex("ops", "seq");
}
export async function retryOp(id: string) {
  const db = await localDb();
  const op = await db.get("ops", id);
  if (op) await db.put("ops", { ...op, status: "waiting", error: undefined });
  await countOps();
  void syncNow();
}
/** Drop a change the server refused. The phone's copy is re-fetched so it matches the server again. */
export async function discardOp(id: string) {
  const db = await localDb();
  await db.delete("ops", id);
  await setMeta({ cursor: null }); // next sync fetches a full copy, undoing what this change did on the phone
  await countOps();
  void syncNow();
}
