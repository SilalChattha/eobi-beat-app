import { revalidatePath } from "next/cache";
import { getMe } from "@/lib/session";
import { push, type Op } from "@/lib/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Changes made on the phone, in order: { ops: [{ id, kind, at, data }], temp: { "-3": 812 } } */
export async function POST(req: Request) {
  const me = await getMe();
  if (!me) return Response.json({ error: "Signed out" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { ops?: Op[]; temp?: Record<string, number> } | null;
  if (!body || !Array.isArray(body.ops)) return Response.json({ error: "Nothing to save." }, { status: 400 });
  const results = await push(me, body.ops.filter((o) => o && typeof o.id === "string" && typeof o.kind === "string"), body.temp ?? {});
  if (results.some((r) => r.ok)) { revalidatePath("/"); revalidatePath("/leads"); revalidatePath("/notices"); }
  return Response.json({ results }, { headers: { "Cache-Control": "no-store" } });
}
