import { getMe } from "@/lib/session";
import { directoryPage } from "@/lib/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Changes to the EOBI directory for the phone: ?after=<last seq>&limit=4000 (our regions; tombstones for rows to drop) */
export async function GET(req: Request) {
  const me = await getMe();
  if (!me) return Response.json({ error: "Signed out" }, { status: 401 });
  const u = new URL(req.url).searchParams;
  try {
    const rows = await directoryPage(me, Number(u.get("after")) || 0, Math.min(Math.max(Number(u.get("limit")) || 4000, 100), 8000));
    return Response.json({ rows }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
