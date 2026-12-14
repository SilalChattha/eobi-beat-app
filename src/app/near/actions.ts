"use server";
import { revalidatePath } from "next/cache";
import { requireMe } from "@/lib/session";
import { clearLeadPosition, locateSome, setLeadPosition } from "@/lib/geo";

/** Find a few more buildings on the map; the screen calls again until `left` is 0. */
export async function locateSomeAction(): Promise<{ looked: number; found: number; left: number; placed: number; error?: string }> {
  const me = await requireMe();
  try { return await locateSome(me); }
  catch (e) { return { looked: 0, found: 0, left: 0, placed: 0, error: (e as Error).message }; }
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
