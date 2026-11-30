import * as XLSX from "xlsx";
import { getMe } from "@/lib/session";
import { batchLetters } from "@/lib/notices";
import { letterOf } from "@/lib/constants";
import { dmy } from "@/lib/dates";

export const runtime = "nodejs";

/** Dispatch register for the office record. */
export async function GET(_: Request, { params }: { params: Promise<{ batchId: string }> }) {
  const me = await getMe();
  if (!me) return new Response("Signed out", { status: 401 });
  const { batchId } = await params;
  try {
    const { rows, batch } = await batchLetters(me, Number(batchId));
    const data = rows.map((r, i) => ({
      "S.No": i + 1, "Ref. No.": r.refNo, Dated: dmy(r.issueDate), "Letter": letterOf(r.type).label,
      "M/S": r.name, Address: r.address, "Building / market": r.location, "Area officer": batch.officerName,
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    ws["!cols"] = [{ wch: 5 }, { wch: 9 }, { wch: 11 }, { wch: 24 }, { wch: 36 }, { wch: 60 }, { wch: 26 }, { wch: 18 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Dispatch register");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="Dispatch_register_batch${batch.id}_${batch.issueDate}.xlsx"`,
      },
    });
  } catch (e) {
    return new Response((e as Error).message, { status: 400 });
  }
}
