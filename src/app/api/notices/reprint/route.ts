import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { getMe, canSeeBeat } from "@/lib/session";
import { noticeLetter } from "@/lib/notices";
import { LettersDoc } from "@/lib/pdf/letters";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Notices already sent, reprinted together as one PDF (each with its original ref no., date, citations and
 * signature): GET ?ids=12,15,40. Order is kept. Notices the officer can't see, or that were cancelled, are skipped.
 */
export async function GET(req: Request) {
  const me = await getMe();
  if (!me) return new Response("Signed out", { status: 401 });
  const ids = [...new Set((new URL(req.url).searchParams.get("ids") ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 300);
  if (!ids.length) return new Response("Choose at least one notice.", { status: 400 });
  const letters = [];
  for (const id of ids) {
    const r = await noticeLetter(id);
    if (r && canSeeBeat(me, r.lead.beatId)) letters.push(r.letter);
  }
  if (!letters.length) return new Response("None of those notices could be found.", { status: 404 });
  const buf = await renderToBuffer(React.createElement(LettersDoc, { letters }) as never);
  return new Response(new Uint8Array(buf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="Sent notices (${letters.length}).pdf"`, "Cache-Control": "private, no-store" },
  });
}
