import { authHelper, finishCheck } from "@/lib/helper";

export const dynamic = "force-dynamic";

/** Result of a live CBA check. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const b = await req.json().catch(() => ({})) as { status?: string; result?: object };
  const h = await authHelper(req);
  if (!h) return Response.json({ error: "Not connected" }, { status: 401 });
  const { id } = await params;
  await finishCheck(h.id, Number(id), b.status === "error" ? "error" : "done", b.result ?? {});
  return Response.json({ ok: true });
}
