import { getMe } from "@/lib/session";
import { batchLetters } from "@/lib/notices";
import { letterOf } from "@/lib/constants";
import { byRef, dispatchFile } from "@/lib/dispatch";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Dispatch register for one batch: ?format=pdf to print (opens in the app), otherwise Excel. */
export async function GET(req: Request, { params }: { params: Promise<{ batchId: string }> }) {
  const me = await getMe();
  if (!me) return new Response("Signed out", { status: 401 });
  const { batchId } = await params;
  const pdf = new URL(req.url).searchParams.get("format") === "pdf";
  try {
    const { rows, batch, letters } = await batchLetters(me, Number(batchId));
    const office = letters[0]?.office;
    const data = rows.map((r) => ({ refNo: r.refNo, issueDate: r.issueDate, letter: letterOf(r.type).label, name: r.name, address: r.address, officer: batch.officerName })).sort(byRef);
    return dispatchFile(data, { office: office?.name ?? "", refPrefix: office?.refPrefix ?? "" }, pdf ? "pdf" : "xlsx", `Dispatch register batch ${batch.id} ${batch.issueDate}`, pdf);
  } catch (e) {
    return new Response((e as Error).message, { status: 400 });
  }
}
