"use client";
import { PdfViewer } from "@/components/PdfViewer";
import { noticesPdfFromSrc } from "@/lib/local/letters";
import type { LocalData } from "@/lib/local/views";

/** A notice PDF made on the phone from its copy (offline), shown in the app's viewer. */
export function LocalPdf({ d, src, name, back }: { d: LocalData; src: string; name: string; back: string }) {
  return <PdfViewer src={src} name={name} back={back} load={() => noticesPdfFromSrc(src, name, d)} />;
}
