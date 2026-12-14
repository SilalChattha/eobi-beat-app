import * as XLSX from "xlsx";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getMe, canSeeBeat } from "@/lib/session";
import { statusOf } from "@/lib/constants";
import { dmy } from "@/lib/dates";
import { describeContacts } from "@/lib/contacts";

export const runtime = "nodejs";

/** Export a list back to Excel in the same column layout it was imported with, filled in. */
export async function GET(req: Request) {
  const me = await getMe();
  if (!me) return new Response("Signed out", { status: 401 });
  const id = Number(new URL(req.url).searchParams.get("campaignId"));
  const [camp] = await db.select().from(schema.campaigns).where(eq(schema.campaigns.id, id));
  if (!camp || !canSeeBeat(me, camp.beatId)) return new Response("Not found", { status: 404 });
  const ls = await db.select().from(schema.leads).where(eq(schema.leads.campaignId, id)).orderBy(asc(schema.leads.rowIndex), asc(schema.leads.id));
  const ns = await db.select().from(schema.notices).where(eq(schema.notices.voided, false));
  const cols = camp.columns.length ? camp.columns : [{ header: "Name", target: "name" }, { header: "Address", target: "address" }];
  const val = (l: (typeof ls)[number], target: string): string | number => {
    if (target === "rowNumber") return l.rowIndex || "";
    if (target.startsWith("extra.")) return l.extra[target.slice(6)] ?? "";
    if (target === "status") return statusOf(l.status).label;
    if (target === "note" || target === "skip") return "";
    const v = (l as unknown as Record<string, unknown>)[target];
    return v === null || v === undefined ? "" : (v as string | number);
  };
  const rows = ls.map((l) => {
    const o: Record<string, string | number> = {};
    for (const c of cols) o[c.header] = val(l, c.target);
    const mine = ns.filter((n) => n.leadId === l.id).sort((a, b) => a.issueDate.localeCompare(b.issueDate));
    o["Contact person (app)"] = l.contactPerson;
    o["Phone (app)"] = l.phones;
    o["People (app)"] = l.contacts?.length > 1 || l.contacts?.[0]?.designation ? describeContacts(l.contacts) : "";
    o["Business started (app)"] = dmy(l.businessStarted);
    o["Status (app)"] = statusOf(l.status).label;
    o["Letters issued (app)"] = mine.map((n) => `${n.type} ${n.refNo} ${dmy(n.issueDate)}`).join("; ");
    o["Next follow-up (app)"] = dmy(l.nextFollowUp);
    return o;
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), camp.name.slice(0, 30) || "Leads");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Response(new Uint8Array(buf), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${camp.name.replace(/[^\w-]+/g, "_")}.xlsx"` },
  });
}
