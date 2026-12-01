import { authHelper, nextWork } from "@/lib/helper";

export const dynamic = "force-dynamic";

/** The helper asks for work: a CBA check, a search to run or resume, or nothing for now. */
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({})) as { cbaReachable?: boolean; checksOnly?: boolean; busy?: string };
  const h = await authHelper(req, { cbaReachable: !!b.cbaReachable, busy: b.busy ?? "" });
  if (!h) return Response.json({ error: "Not connected" }, { status: 401 });
  return Response.json(await nextWork(h.id, !!b.cbaReachable, !!b.checksOnly));
}
