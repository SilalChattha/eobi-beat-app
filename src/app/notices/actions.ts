"use server";

import { revalidatePath } from "next/cache";
import { requireMe } from "@/lib/session";
import { createBatch, planBatch, type BatchInput } from "@/lib/notices";
import type { LetterKey } from "@/lib/constants";

export async function planAction(leadIds: number[], overrides: Record<number, LetterKey | "skip">) {
  const me = await requireMe();
  return planBatch(me, leadIds, overrides);
}

export async function createBatchAction(input: BatchInput): Promise<{ batchId?: number; count?: number; first?: number; last?: number; error?: string }> {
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
