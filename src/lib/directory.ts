/**
 * Registration check against the EOBI directory (lib/eobi.ts): every employer registered with EOBI, kept in
 * step with CBA by the office PC helper. Works for any business name or registration number.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Me } from "./session";
import { addrOverlap, MATCH, nameKey, POSSIBLE, score, searchWords } from "./namematch";
import { directoryVersion } from "./eobi";

const { eobiEmployers: emp, beats, offices } = schema;

/** Regions this officer works in (admins: all). */
export async function myOffices(me: Me) {
  if (me.role === "admin") return db.select({ id: offices.id, name: offices.name, code: offices.code, cbaRegions: offices.cbaRegions }).from(offices).orderBy(offices.code);
  if (!me.beatIds.length) return [];
  return db.selectDistinct({ id: offices.id, name: offices.name, code: offices.code, cbaRegions: offices.cbaRegions }).from(beats)
    .innerJoin(offices, eq(offices.id, beats.officeId)).where(inArray(beats.id, me.beatIds));
}

export type DirMatch = {
  id: number; name: string; mainCode: string; subCode: string; address: string; city: string; ips: number | null;
  score: number; addr: number; verdict: "match" | "possible" | "weak"; region: string; status?: string;
};

/**
 * Look a business up in the EOBI directory. A registration number (digits) is looked up directly; otherwise
 * candidates are found by their distinctive words and scored like CBA's check.
 */
export async function checkDirectory(_me: Me, name: string, address = "", limit = 6): Promise<{ matches: DirMatch[]; searched: boolean; updated: Date | null }> {
  const v = await directoryVersion();
  const updated = v.at ? new Date(v.at) : null;
  const has = v.seq > 0;
  if (!has || !name.trim()) return { matches: [], searched: has, updated };
  const q = name.trim();
  const code = q.replace(/\s+/g, "");
  let where;
  if (/^\d{3,}[-/]?\d*$/.test(code)) {
    const [m, s] = code.split(/[-/]/);
    where = s ? sql`(${emp.mainCode} = ${m} and ${emp.subCode} = ${s})` : sql`(${emp.mainCode} = ${m} or ${emp.mainCode} like ${m + "%"} or ${emp.subCode} = ${m})`;
  } else {
    const words = searchWords(q);
    const keys = (words.length ? words : [nameKey(q)]).filter(Boolean);
    if (!keys.length) return { matches: [], searched: true, updated };
    where = sql`(${sql.join(keys.map((w) => sql`${emp.nameKey} like ${"%" + w.slice(0, Math.max(3, w.length - 1)) + "%"}`), sql` or `)})`;
  }
  const rows = await db.select().from(emp).where(and(eq(emp.removed, false), where)).limit(800);
  const isCode = /^\d{3,}/.test(code);
  const scored = rows.map((r) => {
    const s = isCode ? 1 : score(q, r.name);
    const a = address ? addrOverlap(address, `${r.address} ${r.city}`) : 0;
    return { id: r.id, name: r.name, mainCode: r.mainCode, subCode: r.subCode, address: r.address, city: r.city, ips: r.ips, status: r.status,
      score: s, addr: a, region: r.region, ours: r.ours,
      verdict: (s >= MATCH || (s >= 0.75 && a >= 0.5) ? "match" : s >= POSSIBLE ? "possible" : "weak") as DirMatch["verdict"] };
  }).filter((r) => r.score >= 0.3).sort((a, b) => b.score - a.score || b.addr - a.addr || Number(b.ours) - Number(a.ours));
  return { matches: scored.slice(0, limit), searched: true, updated };
}

export function verdictOf(matches: DirMatch[]) {
  const top = matches[0];
  return !top ? "none" : top.verdict;
}
