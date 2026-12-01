import { authHelper, HELPER_VERSION } from "@/lib/helper";

export const dynamic = "force-dynamic";

/** The helper checks in: confirms its token works and says whether CBA is reachable from its PC. */
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({})) as { cbaReachable?: boolean; version?: string; busy?: string };
  const h = await authHelper(req, { cbaReachable: !!b.cbaReachable, version: b.version, busy: b.busy ?? "" });
  if (!h) return Response.json({ error: "This helper isn't connected. Make a new connection code in the app (Settings → Office PC helper)." }, { status: 401 });
  return Response.json({ ok: true, name: h.name, latest: HELPER_VERSION });
}
