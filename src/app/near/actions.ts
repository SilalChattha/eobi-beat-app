"use server";
import { revalidatePath } from "next/cache";
import { requireMe } from "@/lib/session";
import { clearLeadPosition, placeSome, setLeadPosition } from "@/lib/geo";

export type PlaceResult = { sheet: number; code: number; finder: number; address: number; building: number; looked: number; found: number; left: number; error?: string };

/** Place another batch of businesses on the map; the screen calls again until `left` is 0. */
export async function placeSomeAction(): Promise<PlaceResult> {
  const me = await requireMe();
  try { const r = await placeSome(me); revalidatePath("/near"); return r; }
  catch (e) { return { sheet: 0, code: 0, finder: 0, address: 0, building: 0, looked: 0, found: 0, left: 0, error: (e as Error).message }; }
}

export async function setPositionAction(leadId: number, p: { lat: number; lng: number }, source: "site" | "map"): Promise<{ shared?: number; error?: string }> {
  const me = await requireMe();
  try {
    const r = await setLeadPosition(me, leadId, p, source);
    revalidatePath(`/leads/${leadId}`); revalidatePath("/near");
    return r;
  } catch (e) { return { error: (e as Error).message }; }
}

export async function clearPositionAction(leadId: number): Promise<{ error?: string }> {
  const me = await requireMe();
  try { await clearLeadPosition(me, leadId); revalidatePath(`/leads/${leadId}`); revalidatePath("/near"); return {}; }
  catch (e) { return { error: (e as Error).message }; }
}
