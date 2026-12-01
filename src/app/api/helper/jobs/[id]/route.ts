import { authHelper, reportJob } from "@/lib/helper";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Progress, checkpoint and new results for a search; the answer says run / pause / stop. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const b = await req.json().catch(() => ({}));
  const h = await authHelper(req, { busy: b.busy });
  if (!h) return Response.json({ error: "Not connected" }, { status: 401 });
  const { id } = await params;
  return Response.json(await reportJob(h.id, Number(id), b));
}
