import "server-only";
import { db, schema } from "@/db";
import type { Me } from "./session";
import { canSeeBeat } from "./session";
import { applyPatch } from "./server";
import { noticeLetter } from "./notices";
import { letterOf } from "./constants";

/** Record that a notice was sent on WhatsApp (and keep a new number on the business if asked). */
export async function logWhatsAppSendFor(me: Me, input: { leadId: number; noticeId: number; phone: string; method: "pdf" | "link"; savePhone: boolean; at?: string }) {
  const r = await noticeLetter(input.noticeId);
  if (!r || r.lead.id !== input.leadId || !canSeeBeat(me, r.lead.beatId)) throw new Error("Notice not found.");
  const label = letterOf(r.notice.type)?.label ?? "Notice";
  await db.insert(schema.activities).values({
    leadId: input.leadId, userId: me.id, kind: "whatsapp", outcome: "Notice sent on WhatsApp",
    note: `${label}, Ref ${r.notice.refNo}: ${input.method === "pdf" ? "PDF" : "link"} sent to ${input.phone}`,
    meta: { noticeId: input.noticeId, phone: input.phone, method: input.method },
    createdAt: input.at ? new Date(input.at) : new Date(),
  });
  if (input.savePhone && input.phone && !r.lead.phones.replace(/\D/g, "").includes(input.phone.replace(/\D/g, "").slice(-10))) {
    await applyPatch(me, input.leadId, { phones: [r.lead.phones, input.phone].filter(Boolean).join(", ") });
  }
  return { ok: true };
}
