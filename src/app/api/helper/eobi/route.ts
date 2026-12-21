import { authHelper } from "@/lib/helper";
import { leadsForMatching, saveFlags, syncBegin, syncFail, syncFinish, syncRemove, syncRows, type EmpRow } from "@/lib/eobi";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The office PC helper keeping the EOBI directory in step with CBA:
 *   begin  {total, known, full?}    → {syncId, full}  (known = the last sync this PC completed)
 *   rows   {syncId, rows}           (≤ 3000 a call; new or changed employers, or all of them in a full sync)
 *   remove {syncId, keys}           employers gone from CBA
 *   finish {syncId, message}        / fail {syncId, message}
 *   leads  {}                       → our businesses to look for, and the matches officers turned down
 *   flags  {flags}                  → the helper's full list of businesses it found registered
 */
export async function POST(req: Request) {
  const h = await authHelper(req, { cbaReachable: true });
  if (!h) return Response.json({ error: "Not connected" }, { status: 401 });
  const b = await req.json().catch(() => ({})) as { action?: string; full?: boolean; total?: number; known?: number | null; syncId?: number; rows?: EmpRow[];
    keys?: { mainCode: string; subCode?: string }[]; message?: string; flags?: { leadId: number; mainCode: string; subCode?: string; score: number; addr?: number }[] };
  try {
    switch (b.action) {
      case "begin": return Response.json(await syncBegin(h.id, !!b.full, Number(b.total) || 0, b.known ? Number(b.known) : null));
      case "rows": return Response.json(await syncRows(h.id, Number(b.syncId), b.rows ?? []));
      case "remove": return Response.json(await syncRemove(h.id, Number(b.syncId), b.keys ?? []));
      case "finish": return Response.json(await syncFinish(h.id, Number(b.syncId), b.message ?? ""));
      case "fail": await syncFail(h.id, Number(b.syncId), b.message ?? ""); return Response.json({ ok: true });
      case "leads": return Response.json(await leadsForMatching());
      case "flags": return Response.json(await saveFlags(b.flags ?? []));
    }
    return Response.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
