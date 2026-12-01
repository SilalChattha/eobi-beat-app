import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getMe } from "@/lib/session";
import { myOffices } from "@/lib/directory";
import { nameKey } from "@/lib/namematch";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const { directoryImports: imports, directoryEntries: entries } = schema;
type Row = { name: string; mainCode?: string; subCode?: string; address?: string; city?: string; ips?: number | null; extra?: Record<string, string> };

/**
 * Uploading a region directory, in three calls so big files fit through:
 *   start  {officeId, fileName}        → {importId}
 *   rows   {importId, rows: Row[]}      (≤ 2000 a call)
 *   finish {importId}                   → swaps it in for the region and reports what changed
 */
export async function POST(req: Request) {
  const me = await getMe();
  if (!me) return Response.json({ error: "Signed out" }, { status: 401 });
  const body = await req.json() as { action: string; officeId?: number; fileName?: string; importId?: number; rows?: Row[] };
  const offs = (await myOffices(me)).map((o) => o.id);

  const mine = async (id?: number) => {
    const [imp] = id ? await db.select().from(imports).where(eq(imports.id, id)) : [];
    if (!imp || !offs.includes(imp.officeId) || imp.status !== "pending") throw new Error("That upload isn't open any more. Start again.");
    return imp;
  };
  try {
    if (body.action === "start") {
      if (!body.officeId || !offs.includes(body.officeId)) throw new Error("Choose one of your regions.");
      // an upload left half-done earlier is thrown away
      await db.delete(imports).where(and(eq(imports.officeId, body.officeId), eq(imports.status, "pending")));
      const [imp] = await db.insert(imports).values({ officeId: body.officeId, userId: me.id, fileName: (body.fileName ?? "").slice(0, 200) }).returning();
      return Response.json({ importId: imp.id });
    }
    if (body.action === "rows") {
      const imp = await mine(body.importId);
      const rows = (body.rows ?? []).slice(0, 2000).filter((r) => r.name && String(r.name).trim());
      if (rows.length) await db.insert(entries).values(rows.map((r) => ({
        importId: imp.id, name: String(r.name).trim().slice(0, 300), nameKey: nameKey(String(r.name)),
        mainCode: String(r.mainCode ?? "").trim().slice(0, 60), subCode: String(r.subCode ?? "").trim().slice(0, 60),
        address: String(r.address ?? "").trim().slice(0, 500), city: String(r.city ?? "").trim().slice(0, 100),
        ips: r.ips == null || !Number.isFinite(Number(r.ips)) ? null : Math.round(Number(r.ips)),
        extra: Object.fromEntries(Object.entries(r.extra ?? {}).slice(0, 20).map(([k, v]) => [k.slice(0, 60), String(v).slice(0, 300)])),
      })));
      return Response.json({ ok: true, n: rows.length });
    }
    if (body.action === "finish") {
      const imp = await mine(body.importId);
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(entries).where(eq(entries.importId, imp.id));
      if (!n) throw new Error("No employers were uploaded.");
      const old = await db.select({ id: imports.id }).from(imports).where(and(eq(imports.officeId, imp.officeId), eq(imports.status, "active")));
      let added = n, removed = 0;
      if (old.length) {
        // same employer = same main + sub code (or the same name when a file has no codes)
        const key = (t: string) => sql.raw(`(case when ${t}.main_code <> '' then ${t}.main_code || '/' || ${t}.sub_code else ${t}.name_key end)`);
        const oldIds = sql.join(old.map((o) => sql`${o.id}`), sql`, `);
        const a = await db.execute<{ n: number }>(sql`select count(*)::int as n from directory_entries e where e.import_id = ${imp.id}
          and not exists (select 1 from directory_entries o where o.import_id in (${oldIds}) and ${key("o")} = ${key("e")})`);
        const r = await db.execute<{ n: number }>(sql`select count(*)::int as n from directory_entries o where o.import_id in (${oldIds})
          and not exists (select 1 from directory_entries e where e.import_id = ${imp.id} and ${key("o")} = ${key("e")})`);
        added = Number(a.rows[0]?.n ?? 0); removed = Number(r.rows[0]?.n ?? 0);
        await db.delete(imports).where(inArray(imports.id, old.map((o) => o.id)));
      }
      await db.update(imports).set({ status: "active", total: n, added, removed }).where(and(eq(imports.id, imp.id), ne(imports.status, "active")));
      return Response.json({ ok: true, total: n, added, removed, first: !old.length });
    }
    throw new Error("Unknown action");
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
