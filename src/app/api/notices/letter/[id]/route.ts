import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { getMe, canSeeBeat } from "@/lib/session";
import { noticeFileName, noticeLetter, signIfUnsigned } from "@/lib/notices";
import { LettersDoc } from "@/lib/pdf/letters";

export const runtime = "nodejs";

/** One issued letter as a PDF (signed-in users with access to the business). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await getMe();
  if (!me) return new Response("Signed out", { status: 401 });
  const { id } = await params;
  const r = await noticeLetter(Number(id));
  if (!r || !canSeeBeat(me, r.lead.beatId)) return new Response("Not found", { status: 404 });
  const buf = await renderToBuffer(React.createElement(LettersDoc, { letters: [new URL(req.url).searchParams.get("sign") === "1" ? signIfUnsigned(r.letter, me) : r.letter] }) as never);
  const name = noticeFileName(r.notice.type, r.notice.refNo, r.lead.name);
  return new Response(new Uint8Array(buf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name.replace(/"/g, "")}"`, "Cache-Control": "private, no-store" },
  });
}
