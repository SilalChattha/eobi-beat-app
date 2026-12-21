"use server";
import { revalidatePath } from "next/cache";
import { requireMe } from "@/lib/session";
import { decideFlag, setOfficeRegions } from "@/lib/eobi";

/** It's this employer (the business becomes Registered) or it isn't. */
export async function decideCbaAction(leadId: number, yes: boolean) {
  const me = await requireMe();
  try {
    await decideFlag(me, leadId, yes);
    revalidatePath("/directory"); revalidatePath(`/leads/${leadId}`);
    return { ok: true };
  } catch (e) { return { error: (e as Error).message }; }
}

export async function setRegionsAction(officeId: number, regions: string[]) {
  const me = await requireMe();
  try {
    await setOfficeRegions(me, officeId, regions);
    revalidatePath("/directory");
    return { ok: true };
  } catch (e) { return { error: (e as Error).message }; }
}
