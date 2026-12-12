import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { getMe } from "@/lib/session";
import { batchLetters } from "@/lib/notices";
import { LettersDoc } from "@/lib/pdf/lettersServer";

export const runtime = "nodejs";

export async function GET(_: Request, { params }: { params: Promise<{ batchId: string }> }) {
  const me = await getMe();
  if (!me) return new Response("Signed out", { status: 401 });
  const { batchId } = await params;
  try {
    const { letters, batch } = await batchLetters(me, Number(batchId));
    const buf = await renderToBuffer(React.createElement(LettersDoc, { letters }) as never);
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="Notices_batch${batch.id}_${batch.issueDate}.pdf"`,
      },
    });
  } catch (e) {
    return new Response((e as Error).message, { status: 400 });
  }
}
