/**
 * Region directory: the list of employers already registered with EOBI in a region, uploaded from a
 * spreadsheet. Used to check a business in the field without CBA access.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Me } from "./session";
import { addrOverlap, MATCH, nameKey, POSSIBLE, score, searchWords } from "./namematch";

const { directoryImports: imports, directoryEntries: entries, beats, offices } = schema;

/** Regions this officer works in (admins: all). */
export async function myOffices(me: Me) {
  if (me.role === "admin") return db.select({ id: offices.id, name: offices.name, code: offices.code }).from(offices).orderBy(offices.code);
  if (!me.beatIds.length) return [];
  return db.selectDistinct({ id: offices.id, name: offices.name, code: offices.code }).from(beats)
    .innerJoin(offices, eq(offices.id, beats.officeId)).where(inArray(beats.id, me.beatIds));
}

/** The directory in use for each region, with who updated it and when. */
export async function activeImports(officeIds: number[]) {
  if (!officeIds.length) return [];
  return db.select({ id: imports.id, officeId: imports.officeId, total: imports.total, added: imports.added, removed: imports.removed,
    fileName: imports.fileName, createdAt: imports.createdAt, by: schema.users.name })
    .from(imports).leftJoin(schema.users, eq(schema.users.id, imports.userId))
    .where(and(inArray(imports.officeId, officeIds), eq(imports.status, "active"))).orderBy(desc(imports.createdAt));
}

export type DirMatch = {
  id: number; name: string; mainCode: string; subCode: string; address: string; city: string; ips: number | null;
  score: number; addr: number; verdict: "match" | "possible" | "weak"; region: string;
};

/**
 * Look a business up in the directories of the officer's regions. A registration number (digits) is looked
 * up directly; otherwise candidates are found by their distinctive words and scored like CBA's check.
 */
export async function checkDirectory(me: Me, name: string, address = "", limit = 6): Promise<{ matches: DirMatch[]; searched: boolean; updated: Date | null }> {
  const offs = await myOffices(me);
  const act = await activeImports(offs.map((o) => o.id));
  if (!act.length || !name.trim()) return { matches: [], searched: act.length > 0, updated: act[0]?.createdAt ?? null };
  const importIds = act.map((a) => a.id);
  const region = new Map(act.map((a) => [a.id, offs.find((o) => o.id === a.officeId)?.name ?? ""]));
  const q = name.trim();
  const code = q.replace(/\s+/g, "");
  let where;
  if (/^\d{3,}[-/]?\d*$/.test(code)) {
    where = sql`(${entries.mainCode} = ${code} or ${entries.mainCode} like ${code + "%"} or ${entries.subCode} = ${code})`;
  } else {
    const words = searchWords(q);
    const keys = (words.length ? words : [nameKey(q)]).filter(Boolean);
    if (!keys.length) return { matches: [], searched: true, updated: act[0].createdAt };
    where = sql`(${sql.join(keys.map((w) => sql`${entries.nameKey} like ${"%" + w.slice(0, Math.max(3, w.length - 1)) + "%"}`), sql` or `)})`;
  }
  const rows = await db.select().from(entries).where(and(inArray(entries.importId, importIds), where)).limit(500);
  const isCode = /^\d{3,}/.test(code);
  const scored = rows.map((r) => {
    const s = isCode ? 1 : score(q, r.name);
    const a = address ? addrOverlap(address, `${r.address} ${r.city}`) : 0;
    return { id: r.id, name: r.name, mainCode: r.mainCode, subCode: r.subCode, address: r.address, city: r.city, ips: r.ips,
      score: s, addr: a, region: region.get(r.importId) ?? "",
      verdict: (s >= MATCH || (s >= 0.75 && a >= 0.5) ? "match" : s >= POSSIBLE ? "possible" : "weak") as DirMatch["verdict"] };
  }).filter((r) => r.score >= 0.3).sort((a, b) => b.score - a.score || b.addr - a.addr);
  return { matches: scored.slice(0, limit), searched: true, updated: act[0].createdAt };
}

export function verdictOf(matches: DirMatch[]) {
  const top = matches[0];
  return !top ? "none" : top.verdict;
}
