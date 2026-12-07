import { getMe, canSeeBeat } from "@/lib/session";
import { noticeLetters } from "@/lib/notices";
import { letterOf } from "@/lib/constants";
import { byRef, dispatchFile } from "@/lib/dispatch";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Dispatch register for any set of sent notices (POST { ids, format: "pdf" | "xlsx" }), listed by ref. no.
 * POST so thousands of letters fit; the app downloads or shares the file.
 */
export async function POST(req: Request) {
  const me = await getMe();
  if (!me) return new Response("Signed out", { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { ids?: unknown; format?: string; officer?: string };
  const fill = String(body.officer ?? "").trim().slice(0, 80); // area officer chosen for reprints, for letters with none on record
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 20000);
  if (!ids.length) return new Response("Choose at least one notice.", { status: 400 });
  const found = (await noticeLetters(ids)).filter((r) => canSeeBeat(me, r.lead.beatId));
  if (!found.length) return new Response("None of those notices could be found.", { status: 404 });
  const rows = found.map(({ letter: l }) => ({ refNo: l.refNo, issueDate: l.issueDate, letter: letterOf(l.type).label, name: l.firmName, address: l.firmAddress, officer: l.footer?.officerName || fill })).sort(byRef);
  const o = found[0].letter.office;
  return dispatchFile(rows, { office: o.name, refPrefix: o.refPrefix }, body.format === "xlsx" ? "xlsx" : "pdf", `Dispatch register (${rows.length})`);
}
