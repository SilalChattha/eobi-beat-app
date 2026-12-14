"use server";
import { revalidatePath } from "next/cache";
import { requireMe } from "@/lib/session";
import { clearLeadPosition, placeSome, setLeadPosition } from "@/lib/geo";

export type PlaceResult = { sheet: number; code: number; finder: number; building: number; looked: number; found: number; left: number; error?: string };

/** Place another batch of businesses on the map; the screen calls again until `left` is 0. */
export async function placeSomeAction(): Promise<PlaceResult> {
  const me = await requireMe();
  try { const r = await placeSome(me); revalidatePath("/near"); return r; }
  catch (e) { return { sheet: 0, code: 0, finder: 0, building: 0, looked: 0, found: 0, left: 0, error: (e as Error).message }; }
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

export async function sheetLinksAction(campaignId: number, header: string, items: import("@/lib/geo").SheetLink[], save: boolean) {
  const me = await requireMe();
  try {
    const { addSheetLinks } = await import("@/lib/geo");
    const r = await addSheetLinks(me, campaignId, header, items, save);
    if (save) revalidatePath("/near");
    return r;
  } catch (e) { return { error: (e as Error).message }; }
}

/** A position from a pasted map link, short ones (maps.app.goo.gl/…) included. */
export async function linkPositionAction(link: string): Promise<{ lat?: number; lng?: number; approx?: boolean; error?: string; detail?: string }> {
  const me = await requireMe();
  try {
    const L = await import("@/lib/links");
    const { myCityCentre } = await import("@/lib/geo");
    const p = await L.positionFromLink(link, await myCityCentre(me));
    if (p) return p;
    // the page had no position, but the link named the place: look the name up on the open map
    if (L.lastQuery) {
      const { findByName } = await import("@/lib/geo");
      const q = await findByName(me, L.lastQuery);
      if (q) return { ...q, approx: true, detail: L.lastQuery } as { lat: number; lng: number; approx: boolean; detail: string };
    }
    return { error: "Couldn't find a position in that link. Drop the pin on the map instead, or in Google Maps long-press the spot and paste the numbers it shows (like 31.5108, 74.3433).", detail: L.lastTrail } as { error: string; detail: string };
  } catch { return { error: "Couldn't open that link just now. Try again, or drop the pin on the map." }; }
}

/** Hand the buildings still off the map to the office PC helper, to find on Google Maps. */
export async function startLocateAction(): Promise<{ id?: number; count?: number; already?: boolean; error?: string }> {
  const me = await requireMe();
  try { const { startLocate } = await import("@/lib/geo"); return await startLocate(me); }
  catch (e) { return { error: (e as Error).message }; }
}
export async function stopLocateAction() {
  const me = await requireMe();
  const { stopLocate } = await import("@/lib/geo");
  await stopLocate(me);
  return {};
}
