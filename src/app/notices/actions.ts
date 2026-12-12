"use server";

import { revalidatePath } from "next/cache";
import { requireMe } from "@/lib/session";
import { changeBatchDate, createBatch, planBatch, type BatchInput } from "@/lib/notices";
import type { LetterKey } from "@/lib/constants";

export async function planAction(leadIds: number[], overrides: Record<number, LetterKey | "skip">) {
  const me = await requireMe();
  return planBatch(me, leadIds, overrides);
}

export async function createBatchAction(input: BatchInput): Promise<{ batchId?: number; count?: number; first?: number; last?: number; recorded?: boolean; error?: string }> {
  const me = await requireMe();
  try {
    const r = await createBatch(me, input);
    revalidatePath("/");
    revalidatePath("/leads");
    revalidatePath("/notices");
    return r;
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function changeBatchDateAction(batchId: number, issueDate: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireMe();
  try {
    await changeBatchDate(me, batchId, issueDate);
    revalidatePath("/notices"); revalidatePath("/leads"); revalidatePath("/");
    return { ok: true };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function editNoticeAction(noticeId: number, issueDate: string, refNo: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireMe();
  const { editNotice } = await import("@/lib/notices");
  try { await editNotice(me, noticeId, { issueDate, refNo }); } catch (e) { return { error: (e as Error).message }; }
  revalidatePath("/leads"); revalidatePath("/notices"); revalidatePath("/");
  return { ok: true };
}

export async function removeNoticeAction(noticeId: number): Promise<{ ok?: true; error?: string }> {
  const me = await requireMe();
  const { removeNotice } = await import("@/lib/notices");
  try { await removeNotice(me, noticeId); } catch (e) { return { error: (e as Error).message }; }
  revalidatePath("/leads"); revalidatePath("/notices"); revalidatePath("/");
  return { ok: true };
}

export async function addPastNoticeAction(leadId: number, type: string, issueDate: string, refNo: string): Promise<{ ok?: true; error?: string }> {
  const me = await requireMe();
  const { addPastNotice } = await import("@/lib/notices");
  try { await addPastNotice(me, leadId, { type: type as LetterKey, issueDate, refNo }); } catch (e) { return { error: (e as Error).message }; }
  revalidatePath("/leads"); revalidatePath("/");
  return { ok: true };
}

export async function saveBackfillAction(leadId: number, input: import("@/lib/backfill").BackfillInput): Promise<{ ids?: number[]; error?: string }> {
  const me = await requireMe();
  try {
    const { saveBackfill } = await import("@/lib/backfill");
    const r = await saveBackfill(me, leadId, input);
    revalidatePath("/"); revalidatePath("/leads"); revalidatePath(`/leads/${leadId}`); revalidatePath("/notices");
    return { ids: r.ids };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
