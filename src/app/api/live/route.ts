import { and, eq, gt, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getMe } from "@/lib/session";
import { heartbeat } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Heartbeat + who else is here + latest change marker. Polled every ~15 s by open screens. */
export async function GET(req: Request) {
  const me = await getMe();
  if (!me) return Response.json({ error: "Signed out" }, { status: 401 });
  const leadId = Number(new URL(req.url).searchParams.get("leadId")) || null;
  await heartbeat(me, leadId);
  const others = leadId
    ? await db.select({ id: schema.users.id, name: schema.users.name, color: schema.users.color }).from(schema.presence)
        .innerJoin(schema.users, eq(schema.users.id, schema.presence.userId))
        .where(and(eq(schema.presence.leadId, leadId), ne(schema.presence.userId, me.id), gt(schema.presence.at, new Date(Date.now() - 45_000))))
    : [];
  let version = "";
  if (leadId) {
    const [r] = await db.select({ v: sql<string>`max(${schema.leads.updatedAt})::text` }).from(schema.leads).where(eq(schema.leads.id, leadId));
    version = r?.v ?? "";
  } else if (me.beatIds.length) {
    const r = await db.execute<{ v: string }>(sql`select max(updated_at)::text as v from leads where beat_id in (${sql.join(me.beatIds.map((b) => sql`${b}`), sql`, `)})`);
    version = r.rows[0]?.v ?? "";
  }
  return Response.json({ others, version });
}
