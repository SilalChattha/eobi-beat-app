import { syncNextRef } from "@/lib/notices";
import React from "react";
import { eq } from "drizzle-orm";
import { renderToBuffer } from "@react-pdf/renderer";
import { db, schema } from "@/db";
import { getMe, canSeeBeat } from "@/lib/session";
import { LettersDoc } from "@/lib/pdf/lettersServer";
import { citations } from "@/lib/letters";
import { LETTER_ORDER, type LetterKey } from "@/lib/constants";
import { todayPK } from "@/lib/dates";
import { defaultFooter } from "@/lib/server";

export const runtime = "nodejs";

/** Draft preview of one letter for one lead. Nothing is recorded and no ref no. is used up. */
export async function GET(req: Request) {
  const me = await getMe();
  if (!me) return new Response("Signed out", { status: 401 });
  const url = new URL(req.url);
  const leadId = Number(url.searchParams.get("leadId"));
  const type = url.searchParams.get("type") as LetterKey;
  if (!LETTER_ORDER.includes(type)) return new Response("Bad type", { status: 400 });
  const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, leadId));
  if (!lead || !canSeeBeat(me, lead.beatId)) return new Response("Not found", { status: 404 });
  const [beat] = await db.select().from(schema.beats).where(eq(schema.beats.id, lead.beatId));
  const [office] = beat ? await db.select().from(schema.offices).where(eq(schema.offices.id, beat.officeId)) : [];
  if (!office) return new Response("This business's beat has no region", { status: 400 });
  const hist = await db.select().from(schema.notices).where(eq(schema.notices.leadId, leadId));
  const buf = await renderToBuffer(React.createElement(LettersDoc, {
    letters: [{
      type, refNo: String(await syncNextRef(office.id)), issueDate: todayPK(), firmName: lead.name, firmAddress: lead.address, eobiNo: lead.eobiNo || undefined,
      cites: citations(hist, type),
      office: { name: office.name, addressLines: office.addressLines, phone: office.phone, refPrefix: office.refPrefix, templateSet: office.templateSet },
      signature: { dataUrl: me.signatureDataUrl, width: me.signatureWidth, line: me.signatoryLine },
      footer: me.showFooter ? (({ name, cell }) => ({ officerName: name, officerCell: cell }))(defaultFooter(me)) : null,
    }],
  }) as never);
  return new Response(new Uint8Array(buf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="Draft_${type}_${lead.id}.pdf"` } });
}
