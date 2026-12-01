import { getMe } from "@/lib/session";
import { checkDirectory } from "@/lib/directory";

export const dynamic = "force-dynamic";

/** GET ?q=name&addr=address → matches in the officer's region directories. */
export async function GET(req: Request) {
  const me = await getMe();
  if (!me) return Response.json({ error: "Signed out" }, { status: 401 });
  const u = new URL(req.url);
  const res = await checkDirectory(me, (u.searchParams.get("q") ?? "").slice(0, 200), (u.searchParams.get("addr") ?? "").slice(0, 300), 8);
  return Response.json(res);
}
