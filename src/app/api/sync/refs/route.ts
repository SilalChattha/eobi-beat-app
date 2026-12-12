import { getMe } from "@/lib/session";
import { reserveRefs, returnRefs } from "@/lib/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Ref numbers held by this phone: { action: "reserve", officeId, count } or { action: "return", id } */
export async function POST(req: Request) {
  const me = await getMe();
  if (!me) return Response.json({ error: "Signed out" }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { action?: string; officeId?: number; count?: number; id?: number };
  try {
    if (b.action === "reserve") return Response.json({ held: await reserveRefs(me, Number(b.officeId), Number(b.count) || 20) });
    if (b.action === "return") return Response.json(await returnRefs(me, Number(b.id)));
    return Response.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
