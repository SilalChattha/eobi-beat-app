import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { verifyNoticeToken } from "@/lib/share";
import { noticeFileName, noticeLetter } from "@/lib/notices";
import { LettersDoc } from "@/lib/pdf/lettersServer";

export const runtime = "nodejs";

/** Public, expiring link to one notice's PDF, sent to the employer on WhatsApp. */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const id = await verifyNoticeToken(token);
  if (!id) return new Response("This link has expired. Please contact EOBI for a fresh copy of the notice.", { status: 410, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const r = await noticeLetter(id);
  if (!r) return new Response("This notice is no longer available.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const buf = await renderToBuffer(React.createElement(LettersDoc, { letters: [r.letter] }) as never);
  const name = noticeFileName(r.notice.type, r.notice.refNo, r.lead.name);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${name.replace(/"/g, "")}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
