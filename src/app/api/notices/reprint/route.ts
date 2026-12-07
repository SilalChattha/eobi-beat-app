import React from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { getMe, canSeeBeat } from "@/lib/session";
import { noticeLetters, signIfUnsigned } from "@/lib/notices";
import { LettersDoc } from "@/lib/pdf/letters";
import { REPRINT_PART } from "@/lib/reprint";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Notices already sent, reprinted together as one PDF (each with its original ref no., date, citations and
 * signature): GET ?ids=12,15,40. Order is kept. Up to REPRINT_PART letters per request; the app asks for
 * bigger sets in parts and joins them. Notices the officer can't see, or that were cancelled, are skipped.
 */
export async function GET(req: Request) {
  const me = await getMe();
  if (!me) return new Response("Signed out", { status: 401 });
  const url = new URL(req.url);
  const sign = url.searchParams.get("sign") === "1";
  const ids = [...new Set((url.searchParams.get("ids") ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return new Response("Choose at least one notice.", { status: 400 });
  if (ids.length > REPRINT_PART) return new Response(`At most ${REPRINT_PART} letters per part.`, { status: 400 });
  const letters = (await noticeLetters(ids)).filter((r) => canSeeBeat(me, r.lead.beatId)).map((r) => (sign ? signIfUnsigned(r.letter, me) : r.letter));
  if (!letters.length) return new Response("None of those notices could be found.", { status: 404 });
  const buf = await renderToBuffer(React.createElement(LettersDoc, { letters }) as never);
  // streamed, so a large part isn't held to the size limit on a single response
  const body = new ReadableStream<Uint8Array>({
    start(c) { for (let i = 0; i < buf.length; i += 1 << 20) c.enqueue(new Uint8Array(buf.subarray(i, i + (1 << 20)))); c.close(); },
  });
  return new Response(body, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="Sent notices (${letters.length}).pdf"`, "Cache-Control": "private, no-store", "X-Letter-Count": String(letters.length) },
  });
}
