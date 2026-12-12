import { getMe } from "@/lib/session";
import { pull } from "@/lib/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Everything on my beats (first time), or what changed since ?t=…&a=… */
export async function GET(req: Request) {
  const me = await getMe();
  if (!me) return Response.json({ error: "Signed out" }, { status: 401 });
  const u = new URL(req.url).searchParams;
  const t = u.get("t"), a = Number(u.get("a"));
  const cursor = t && !Number.isNaN(Date.parse(t)) && Number.isFinite(a) ? { t, a } : null;
  return Response.json(await pull(me, cursor), { headers: { "Cache-Control": "no-store" } });
}
