"use client";
/**
 * Letters made on the phone: the same letter layout as the server's (lib/pdf/letters), filled from the phone's
 * copy. Used for notices issued offline, and to view / share a sent notice when the server can't be reached.
 */
import React from "react";
import type { LetterData } from "@/lib/pdf/letters";
import { citations, type NoticeLite } from "@/lib/letters";
import type { LetterKey } from "@/lib/constants";
import { safePdfName } from "@/lib/fileName";
import { letterOf } from "@/lib/constants";
import type { LocalData } from "./views";
import type { LLead, LNotice } from "./db";
import { loadLocal } from "./views";

export type PrintWith = { sign: boolean; footer: { officerName: string; officerCell: string } | null };

/** A letter for a business, from the phone's copy. `notice` is the letter itself (or the one about to be issued). */
export function letterData(d: LocalData, lead: LLead, notice: Pick<LNotice, "id" | "type" | "refNo" | "issueDate" | "signed" | "footer">, how: PrintWith): LetterData | null {
  const beat = d.beats.find((b) => b.id === lead.beatId);
  const office = d.offices.find((o) => o.id === beat?.officeId);
  if (!office) return null;
  const me = d.meta.me!;
  const history: NoticeLite[] = (d.byLead.notices.get(lead.id) ?? []).filter((h) => h.id !== notice.id && h.issueDate <= notice.issueDate && !h.voided);
  return {
    type: notice.type as LetterKey, refNo: notice.refNo, issueDate: notice.issueDate,
    firmName: lead.name, firmAddress: lead.address, eobiNo: lead.eobiNo || undefined,
    cites: citations(history, notice.type as LetterKey),
    office: { name: office.name, addressLines: office.addressLines, phone: office.phone, refPrefix: office.refPrefix, templateSet: office.templateSet },
    signature: how.sign && me.signatureDataUrl ? { dataUrl: me.signatureDataUrl, width: me.signatureWidth, line: me.signatoryLine } : { dataUrl: null, width: 150, line: me.signatoryLine || office.signatoryDefault },
    footer: how.footer,
  };
}

/** Render letters to a PDF file on the phone (the PDF library loads the first time; the app keeps it for offline use). */
export async function lettersPdf(letters: LetterData[], name: string): Promise<File> {
  const [{ pdf }, { LettersDoc }] = await Promise.all([import("@react-pdf/renderer"), import("@/lib/pdf/letters")]);
  const blob = await pdf(React.createElement(LettersDoc, { letters }) as never).toBlob();
  return new File([blob], safePdfName(name), { type: "application/pdf" });
}

export function letterFileName(type: string, refNo: string, firm: string) {
  return `EOBI ${letterOf(type)?.label ?? "Notice"} ${refNo} - ${firm}`;
}

/** Load the PDF library now (while there's a connection), so it's on the phone for offline letters. */
export function warmPdf() {
  void import("@react-pdf/renderer").catch(() => {});
  void import("@/lib/pdf/letters").catch(() => {});
  // the in-app PDF viewer and its worker
  void import("pdfjs-dist").then(() => fetch(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString())).catch(() => {});
  void fetch("/eobi-logo.png").catch(() => {});
}

/**
 * A notice PDF from the phone's copy, for the same addresses the app uses online:
 *   /api/notices/letter/12?sign=1&fn=…   /api/notices/reprint?ids=1,2   /api/notices/34/pdf
 * Each letter is drawn as it was issued (its signer and area officer); `sign` / `fn` add mine to letters that
 * have none on record, like reprints online.
 */
export async function noticesPdfFromSrc(src: string, name: string, data?: LocalData): Promise<File> {
  const d = data ?? (await loadLocal());
  const u = new URL(src, "http://x");
  const sign = u.searchParams.get("sign") === "1";
  const fn = (u.searchParams.get("fn") ?? "").trim(), fc = (u.searchParams.get("fc") ?? "").trim();
  let ns: LNotice[] = [];
  const one = u.pathname.match(/^\/api\/notices\/letter\/(-?\d+)$/);
  const batch = u.pathname.match(/^\/api\/notices\/(\d+)\/pdf$/);
  if (u.pathname === "/api/notices/preview") {
    // a draft of the next letter, like online: the next number (here, the first one this phone holds), today, my signature
    const lead = d.leads.find((l) => l.id === Number(u.searchParams.get("leadId")));
    if (!lead) throw new Error("That business isn't on this phone.");
    const me = d.meta.me!;
    const officeId = d.beats.find((b) => b.id === lead.beatId)?.officeId;
    const held = d.meta.held.filter((h) => h.officeId === officeId).flatMap((h) => Array.from({ length: h.last - h.first + 1 }, (_, i) => h.first + i).filter((r) => !h.used.includes(r)));
    const office = d.offices.find((o) => o.id === officeId);
    const ref = String(held[0] ?? office?.nextRef ?? "");
    const draft = letterData(d, lead, { id: 0, type: String(u.searchParams.get("type")), refNo: ref, issueDate: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date()), signed: true, footer: me.showFooter },
      { sign: !!me.signatureDataUrl, footer: me.showFooter ? { officerName: me.footerName, officerCell: me.footerCell } : null });
    if (!draft) throw new Error("This business's beat has no region.");
    return lettersPdf([draft], name);
  }
  if (one) ns = d.notices.filter((n) => n.id === Number(one[1]));
  else if (u.pathname === "/api/notices/reprint") { const ids = (u.searchParams.get("ids") ?? "").split(",").map(Number); ns = ids.map((id) => d.notices.find((n) => n.id === id)).filter((n): n is LNotice => !!n); }
  else if (batch) ns = d.notices.filter((n) => n.batchId === Number(batch[1]));
  else throw new Error("This PDF needs a connection.");
  const me = d.meta.me!;
  const letters = ns.filter((n) => !n.voided).map((n) => {
    const lead = d.leads.find((l) => l.id === n.leadId);
    if (!lead) return null;
    // signed by me when issued, or unsigned and I chose to sign reprints
    const mine = n.signed ? n.signedBy === me.id || n.signedBy == null : sign;
    const footer = n.officerName ? { officerName: n.officerName, officerCell: n.officerCell ?? "" } : fn ? { officerName: fn, officerCell: fc } : null;
    return letterData(d, lead, n, { sign: mine, footer });
  }).filter((x): x is LetterData => !!x);
  if (!letters.length) throw new Error("That notice isn't on this phone.");
  return lettersPdf(letters, name);
}
