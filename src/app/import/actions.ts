"use server";

import { and, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { requireMe, canSeeBeat } from "@/lib/session";
import type { FieldDef } from "@/db/schema";

export type ImportRow = {
  name: string; address: string; location: string; area: string; category: string; contactPerson: string; phones: string;
  insuredPersons: number | null; eobiNo: string; status: string; note: string; rowIndex: number; extra: Record<string, string>;
};

export async function findDuplicates(beatId: number, names: string[]) {
  const me = await requireMe();
  if (!canSeeBeat(me, beatId) || !names.length) return [];
  const lower = [...new Set(names.map((n) => n.trim().toLowerCase()))];
  const out: string[] = [];
  for (let i = 0; i < lower.length; i += 500) {
    const chunk = lower.slice(i, i + 500);
    const rows = await db.select({ name: schema.leads.name }).from(schema.leads)
      .where(and(eq(schema.leads.beatId, beatId), inArray(sql`lower(${schema.leads.name})`, chunk)));
    out.push(...rows.map((r) => r.name.toLowerCase()));
  }
  return [...new Set(out)];
}

export async function importCampaign(input: {
  beatId: number; name: string; sourceFile: string; fieldDefs: FieldDef[]; columns: { header: string; target: string }[]; rows: ImportRow[]; skipNames: string[];
}): Promise<{ campaignId?: number; count?: number; error?: string }> {
  const me = await requireMe();
  if (!canSeeBeat(me, input.beatId)) return { error: "You can't import into that beat." };
  if (!input.name.trim()) return { error: "Name the list." };
  const skip = new Set(input.skipNames.map((n) => n.toLowerCase()));
  const rows = input.rows.filter((r) => r.name.trim() && !skip.has(r.name.trim().toLowerCase()));
  if (!rows.length) return { error: "No rows to import." };
  const [camp] = await db.insert(schema.campaigns).values({
    beatId: input.beatId, name: input.name.trim(), sourceFile: input.sourceFile, fieldDefs: input.fieldDefs, columns: input.columns, createdBy: me.id,
  }).returning();
  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400);
    const inserted = await db.insert(schema.leads).values(chunk.map((r) => ({
      beatId: input.beatId, campaignId: camp.id, name: r.name.trim(), address: r.address, location: r.location, area: r.area,
      category: r.category, contactPerson: r.contactPerson, phones: r.phones, insuredPersons: r.insuredPersons, eobiNo: r.eobiNo,
      status: r.status || "not_visited", extra: r.extra, rowIndex: r.rowIndex,
    }))).returning({ id: schema.leads.id });
    const notes = chunk.map((r, j) => ({ r, id: inserted[j].id })).filter((x) => x.r.note.trim());
    if (notes.length) await db.insert(schema.activities).values(notes.map((x) => ({ leadId: x.id, userId: me.id, kind: "import", note: x.r.note.trim(), outcome: "Remarks from list" })));
  }
  revalidatePath("/");
  revalidatePath("/leads");
  return { campaignId: camp.id, count: rows.length };
}
