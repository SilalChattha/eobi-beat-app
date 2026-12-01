import { getMe } from "@/lib/session";
import { applyPatch, type LeadPatch } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Saves a detail that was still being typed when the page closed (sent with navigator.sendBeacon). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me) return Response.json({ error: "Signed out" }, { status: 401 });
  const { id } = await params;
  let patch: LeadPatch;
  try { patch = (await req.json()) as LeadPatch; } catch { return Response.json({ error: "Bad request" }, { status: 400 }); }
  try {
    const changed = await applyPatch(me, Number(id), patch);
    return Response.json({ changed });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
