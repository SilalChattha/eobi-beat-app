import "server-only";
import React from "react";
import * as XLSX from "xlsx";
import { renderToBuffer } from "@react-pdf/renderer";
import { DispatchDoc, type DispatchMeta, type DispatchRow } from "./pdf/dispatch";
import { dmy } from "./dates";

export type { DispatchRow, DispatchMeta };

const refNum = (r: string) => { const m = String(r).match(/(\d+)\s*$/); return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER; };
/** Register order: by ref. no., then date. */
export const byRef = (a: DispatchRow, b: DispatchRow) => refNum(a.refNo) - refNum(b.refNo) || a.issueDate.localeCompare(b.issueDate);

const safe = (s: string) => s.replace(/[^\w\- ()]+/g, "").trim() || "Dispatch register";

/** The register as a file: a PDF to print (landscape A4) or an Excel sheet. */
export async function dispatchFile(rows: DispatchRow[], meta: DispatchMeta, format: "pdf" | "xlsx", name: string, inline = false) {
  if (format === "pdf") {
    const buf = await renderToBuffer(React.createElement(DispatchDoc, { rows, meta }) as never);
    return new Response(new Uint8Array(buf), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safe(name)}.pdf"`, "Cache-Control": "private, no-store" },
    });
  }
  const ws = XLSX.utils.json_to_sheet(rows.map((r, i) => ({
    "S.No": i + 1, "Ref. No.": r.refNo, "Full ref.": `${meta.refPrefix}${r.refNo}`, Dated: dmy(r.issueDate), Letter: r.letter,
    "M/S": r.name, Address: r.address, "Area officer": r.officer, "Remarks / Receipt": "",
  })));
  ws["!cols"] = [{ wch: 5 }, { wch: 9 }, { wch: 26 }, { wch: 11 }, { wch: 12 }, { wch: 36 }, { wch: 60 }, { wch: 18 }, { wch: 20 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Dispatch register");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Response(new Uint8Array(buf), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${safe(name)}.xlsx"`, "Cache-Control": "private, no-store" },
  });
}
