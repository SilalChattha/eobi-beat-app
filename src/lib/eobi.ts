/**
 * EOBI directory: every employer registered with EOBI, kept in step with the CBA database by the office PC
 * helper (helper 1.2+, which reads CBA's Oracle database with a read-only connection that stays on that PC).
 *
 * A sync is begin → rows (batches) → remove → finish. A "full" sync sends every employer and anything not
 * sent is marked removed; otherwise the helper sends only what changed since its last sync. The helper then
 * matches our lists against its copy and reports the businesses it found registered (lead_cba), for the
 * officer to confirm.
 */
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { nameKey } from "./namematch";
import type { Me } from "./session";

const { eobiEmployers: emp, eobiSyncs: syncs, leadCba, offices, leads, beats, helpers } = schema;

export const EOBI_HELPER_VERSION = "1.2";
const key = (s: string) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export type EmpRow = {
  mainCode: string; subCode?: string; name: string; region?: string; city?: string; address?: string;
  status?: string; regDate?: string; ips?: number | null; extra?: Record<string, string>; hash?: string;
};

/* ------------------------------------------------------------------ our regions */

/** Which CBA regions are ours: the ones set on each office, or (if none set) any region whose name is in an office's name. */
export async function ourRegionRule() {
  const offs = await db.select({ id: offices.id, name: offices.name, code: offices.code, cbaRegions: offices.cbaRegions }).from(offices);
  const explicit = new Set(offs.flatMap((o) => (o.cbaRegions ?? []).map(key)).filter(Boolean));
  const auto = offs.filter((o) => !(o.cbaRegions ?? []).length).map((o) => key(o.name));
  return {
    offices: offs,
    ours(region: string) {
      const r = key(region);
      if (!r) return false;
      if (explicit.has(r)) return true;
      return r.length >= 4 && auto.some((n) => n.includes(r));
    },
  };
}

/** Regions seen in the directory, with how many employers and whether they're ours. */
export async function regionsSeen() {
  const r = await db.execute<{ region: string; n: number; ours: boolean }>(sql`
    select region, count(*)::int as n, bool_or(ours) as ours from eobi_employers where not removed group by region order by region`);
  return r.rows.map((x) => ({ region: x.region, n: Number(x.n), ours: !!x.ours }));
}

/** Admin: set which CBA regions belong to an office. The next sync re-sends everything so their details fill in. */
export async function setOfficeRegions(me: Me, officeId: number, regions: string[]) {
  if (me.role !== "admin") throw new Error("Only an admin can change this.");
  const clean = [...new Set(regions.map((r) => String(r).trim()).filter(Boolean))].slice(0, 50);
  await db.update(offices).set({ cbaRegions: clean }).where(eq(offices.id, officeId));
  const rule = await ourRegionRule();
  const all = await regionsSeen();
  const now = all.filter((x) => rule.ours(x.region)).map((x) => x.region);
  // rows whose "ours" flips get a new seq so phones add or drop them
  if (now.length) {
    // hash cleared: their addresses were never kept, so the next pass rewrites them in full
    await db.execute(sql`update eobi_employers set ours = true, hash = '', seq = nextval('eobi_seq'), updated_at = now()
      where not ours and region in (${sql.join(now.map((r) => sql`${r}`), sql`, `)})`);
    await db.execute(sql`update eobi_employers set ours = false, address = '', extra = '{}'::jsonb, seq = nextval('eobi_seq'), updated_at = now()
      where ours and region not in (${sql.join(now.map((r) => sql`${r}`), sql`, `)})`);
  } else {
    await db.execute(sql`update eobi_employers set ours = false, address = '', extra = '{}'::jsonb, seq = nextval('eobi_seq'), updated_at = now() where ours`);
  }
  // a "reset" marker: helpers see a new last sync and send everything again (to fill in the new regions' details)
  await db.insert(syncs).values({ status: "reset", message: "Our regions changed", finishedAt: new Date() });
  return { ok: true };
}

/* ------------------------------------------------------------------ sync from the helper */

async function lastSyncId() {
  const [r] = await db.select({ id: syncs.id }).from(syncs).where(inArray(syncs.status, ["done", "reset"])).orderBy(desc(syncs.id)).limit(1);
  return r?.id ?? 0;
}

/**
 * Start a pass. `known` is the last sync this PC completed: if anything happened since (another PC synced,
 * our regions changed, or this PC is new) it must send everything (a full pass); otherwise only what changed.
 */
export async function syncBegin(helperId: number, full: boolean, total: number, known: number | null) {
  // a sync left running by a PC that went away is closed off
  await db.update(syncs).set({ status: "error", message: "Not finished", finishedAt: new Date() })
    .where(and(eq(syncs.status, "running"), sql`${syncs.startedAt} < now() - interval '2 hours'`));
  const last = await lastSyncId();
  const isFull = full || !known || known !== last;
  const [s] = await db.insert(syncs).values({ helperId, full: isFull, total }).returning({ id: syncs.id });
  return { syncId: s.id, lastSyncId: last, full: isFull };
}

async function openSync(helperId: number, syncId: number) {
  const [s] = await db.select().from(syncs).where(eq(syncs.id, syncId));
  if (!s || s.status !== "running" || s.helperId !== helperId) throw new Error("That sync isn't open any more.");
  return s;
}

const str = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Save a batch of employers (new or changed; in a full sync, every one). Unchanged rows only get marked as seen. */
export async function syncRows(helperId: number, syncId: number, rows: EmpRow[]) {
  const s = await openSync(helperId, syncId);
  const rule = await ourRegionRule();
  const clean = new Map<string, ReturnType<typeof tidy>>();
  function tidy(r: EmpRow) {
    const region = str(r.region, 120);
    const ours = rule.ours(region);
    return {
      mainCode: str(r.mainCode, 60), subCode: str(r.subCode, 60), name: str(r.name, 300) || "(no name)", nameKey: nameKey(String(r.name ?? "")),
      region, city: str(r.city, 100), address: ours ? str(r.address, 500) : "", status: str(r.status, 60), regDate: str(r.regDate, 30),
      ips: r.ips == null || !Number.isFinite(Number(r.ips)) ? null : Math.round(Number(r.ips)),
      extra: ours ? Object.fromEntries(Object.entries(r.extra ?? {}).slice(0, 20).map(([k, v]) => [str(k, 60), str(v, 300)])) : {},
      ours, hash: str(r.hash, 64),
    };
  }
  for (const r of rows.slice(0, 3000)) {
    if (!str(r.mainCode, 60)) continue;
    const t = tidy(r);
    clean.set(`${t.mainCode}\u0001${t.subCode}`, t);
  }
  const list = [...clean.values()];
  if (!list.length) return { added: 0, changed: 0 };
  const mains = list.map((r) => r.mainCode), subs = list.map((r) => r.subCode);
  const have = await db.execute<{ main_code: string; sub_code: string; hash: string; removed: boolean; ours: boolean }>(sql`
    select e.main_code, e.sub_code, e.hash, e.removed, e.ours from eobi_employers e
    join unnest(${sql`array[${sql.join(mains.map((m) => sql`${m}`), sql`, `)}]::text[]`}, ${sql`array[${sql.join(subs.map((m) => sql`${m}`), sql`, `)}]::text[]`}) as k(m, s)
      on e.main_code = k.m and e.sub_code = k.s`);
  const old = new Map(have.rows.map((h) => [`${h.main_code}\u0001${h.sub_code}`, h]));
  let added = 0, changed = 0;
  const write: typeof list = [], seen: typeof list = [];
  for (const r of list) {
    const o = old.get(`${r.mainCode}\u0001${r.subCode}`);
    if (!o) { added++; write.push(r); }
    else if (o.removed || o.hash !== r.hash || !r.hash || o.ours !== r.ours) { changed++; write.push(r); }
    else seen.push(r);
  }
  for (let i = 0; i < write.length; i += 500) {
    const part = write.slice(i, i + 500);
    await db.execute(sql`
      insert into eobi_employers (main_code, sub_code, name, name_key, region, city, address, status, reg_date, ips, extra, ours, removed, hash, seq, seen_sync, updated_at)
      values ${sql.join(part.map((r) => sql`(${r.mainCode}, ${r.subCode}, ${r.name}, ${r.nameKey}, ${r.region}, ${r.city}, ${r.address}, ${r.status}, ${r.regDate},
        ${r.ips}, ${JSON.stringify(r.extra)}::jsonb, ${r.ours}, false, ${r.hash}, nextval('eobi_seq'), ${syncId}, now())`), sql`, `)}
      on conflict (main_code, sub_code) do update set name = excluded.name, name_key = excluded.name_key, region = excluded.region, city = excluded.city,
        address = excluded.address, status = excluded.status, reg_date = excluded.reg_date, ips = excluded.ips, extra = excluded.extra, ours = excluded.ours,
        removed = false, hash = excluded.hash, seq = excluded.seq, seen_sync = excluded.seen_sync, updated_at = now()`);
  }
  if (s.full && seen.length) {
    for (let i = 0; i < seen.length; i += 1500) {
      const part = seen.slice(i, i + 1500);
      await db.execute(sql`update eobi_employers e set seen_sync = ${syncId}
        from unnest(${sql`array[${sql.join(part.map((r) => sql`${r.mainCode}`), sql`, `)}]::text[]`}, ${sql`array[${sql.join(part.map((r) => sql`${r.subCode}`), sql`, `)}]::text[]`}) as k(m, s)
        where e.main_code = k.m and e.sub_code = k.s`);
    }
  }
  await db.update(syncs).set({ added: sql`${syncs.added} + ${added}`, changed: sql`${syncs.changed} + ${changed}` }).where(eq(syncs.id, syncId));
  return { added, changed };
}

/** Employers no longer in CBA (sent by an incremental sync). */
export async function syncRemove(helperId: number, syncId: number, keys: { mainCode: string; subCode?: string }[]) {
  await openSync(helperId, syncId);
  const ks = keys.slice(0, 5000).map((k) => ({ m: str(k.mainCode, 60), s: str(k.subCode, 60) })).filter((k) => k.m);
  if (!ks.length) return { removed: 0 };
  const r = await db.execute(sql`update eobi_employers e set removed = true, seq = nextval('eobi_seq'), updated_at = now()
    from unnest(${sql`array[${sql.join(ks.map((k) => sql`${k.m}`), sql`, `)}]::text[]`}, ${sql`array[${sql.join(ks.map((k) => sql`${k.s}`), sql`, `)}]::text[]`}) as k(m, s)
    where e.main_code = k.m and e.sub_code = k.s and not e.removed`);
  const n = Number((r as { rowCount?: number }).rowCount ?? 0);
  await db.update(syncs).set({ removed: sql`${syncs.removed} + ${n}` }).where(eq(syncs.id, syncId));
  return { removed: n };
}

export async function syncFinish(helperId: number, syncId: number, message = "") {
  const s = await openSync(helperId, syncId);
  let removed = 0;
  if (s.full) {
    const r = await db.execute(sql`update eobi_employers set removed = true, seq = nextval('eobi_seq'), updated_at = now()
      where not removed and (seen_sync is null or seen_sync <> ${syncId})`);
    removed = Number((r as { rowCount?: number }).rowCount ?? 0);
  }
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(emp).where(eq(emp.removed, false));
  await db.update(syncs).set({ status: "done", total: Number(n), removed: sql`${syncs.removed} + ${removed}`, message: str(message, 300), finishedAt: new Date() })
    .where(eq(syncs.id, syncId));
  // a check that found nothing new replaces the previous such check, so the history shows real changes
  await db.execute(sql`delete from eobi_syncs where status = 'done' and not "full" and added = 0 and changed = 0 and removed = 0 and id < ${syncId}
    and id <> (select coalesce(max(id), 0) from eobi_syncs where status in ('done', 'reset') and id < ${syncId})`);
  await db.execute(sql`delete from eobi_syncs where id < (select coalesce(min(id), 0) from (select id from eobi_syncs order by id desc limit 60) t)`);
  return { ok: true, total: Number(n) };
}

export async function syncFail(helperId: number, syncId: number, message: string) {
  await db.update(syncs).set({ status: "error", message: str(message, 300), finishedAt: new Date() })
    .where(and(eq(syncs.id, syncId), eq(syncs.helperId, helperId), eq(syncs.status, "running")));
}

/* ------------------------------------------------------------------ status for the app */

export async function directoryStatus() {
  const [counts] = (await db.execute<{ total: number; ours: number }>(sql`
    select count(*) filter (where not removed)::int as total, count(*) filter (where not removed and ours)::int as ours from eobi_employers`)).rows;
  const history = await db.select({ id: syncs.id, full: syncs.full, status: syncs.status, total: syncs.total, added: syncs.added, changed: syncs.changed,
    removed: syncs.removed, message: syncs.message, startedAt: syncs.startedAt, finishedAt: syncs.finishedAt, helper: helpers.name })
    .from(syncs).leftJoin(helpers, eq(helpers.id, syncs.helperId)).orderBy(desc(syncs.id)).limit(12);
  const lastDone = history.find((h) => h.status === "done") ?? null;
  const running = history.find((h) => h.status === "running") ?? null;
  return { total: Number(counts?.total ?? 0), ours: Number(counts?.ours ?? 0), lastDone, running, history };
}

/* ------------------------------------------------------------------ matching our lists */

/** The businesses on our lists the helper should look for in CBA (not already registered or settled). */
export async function leadsForMatching() {
  const rows = await db.execute<{ id: number; name: string; address: string; eobi_no: string; office: string }>(sql`
    select l.id, l.name, l.address, l.eobi_no, o.name as office from leads l join beats b on b.id = l.beat_id join offices o on o.id = b.office_id
    where l.status not in ('registered', 'not_applicable')
      and not exists (select 1 from lead_cba c where c.lead_id = l.id and c.state = 'confirmed')`);
  const dismissed = await db.select({ leadId: leadCba.leadId, mainCode: leadCba.mainCode, subCode: leadCba.subCode }).from(leadCba).where(eq(leadCba.state, "dismissed"));
  const [v] = (await db.execute<{ v: string }>(sql`select concat(count(*), '-', coalesce(max(extract(epoch from updated_at))::bigint, 0),
    '-', (select count(*) from lead_cba where state <> 'new')) as v from leads`)).rows;
  return {
    version: String(v?.v ?? ""),
    leads: rows.rows.map((r) => ({ id: Number(r.id), name: r.name, address: r.address, eobiNo: r.eobi_no, office: r.office })),
    dismissed: dismissed.map((d) => ({ leadId: d.leadId, key: `${d.mainCode}/${d.subCode}` })),
  };
}

type Flag = { leadId: number; mainCode: string; subCode?: string; score: number; addr?: number };

/** The helper's full list of matches. New ones are flagged; a flag the officer hasn't acted on goes if it no longer matches. */
export async function saveFlags(flags: Flag[]) {
  const ok = flags.filter((f) => Number.isFinite(Number(f.leadId)) && f.mainCode).slice(0, 20000);
  let added = 0;
  for (let i = 0; i < ok.length; i += 400) {
    const part = ok.slice(i, i + 400);
    const r = await db.execute<{ inserted: boolean }>(sql`
      insert into lead_cba (lead_id, employer_id, main_code, sub_code, name, region, status, score, addr, state, found_at)
      select f.lead_id, e.id, e.main_code, e.sub_code, e.name, e.region, e.status, f.score, f.addr, 'new', now()
      from (values ${sql.join(part.map((f) => sql`(${Number(f.leadId)}::int, ${str(f.mainCode, 60)}, ${str(f.subCode, 60)}, ${Number(f.score) || 0}::real, ${Number(f.addr) || 0}::real)`), sql`, `)})
        as f(lead_id, main_code, sub_code, score, addr)
      join eobi_employers e on e.main_code = f.main_code and e.sub_code = f.sub_code and not e.removed
      join leads l on l.id = f.lead_id
      on conflict (lead_id) do update set employer_id = excluded.employer_id, main_code = excluded.main_code, sub_code = excluded.sub_code,
        name = excluded.name, region = excluded.region, status = excluded.status, score = excluded.score, addr = excluded.addr,
        state = 'new', found_at = case when lead_cba.main_code = excluded.main_code and lead_cba.sub_code = excluded.sub_code then lead_cba.found_at else now() end
      where lead_cba.state = 'new' or (lead_cba.state = 'dismissed' and (lead_cba.main_code, lead_cba.sub_code) <> (excluded.main_code, excluded.sub_code))
      returning (xmax = 0) as inserted`);
    added += r.rows.filter((x) => x.inserted).length;
  }
  const keep = ok.map((f) => Number(f.leadId));
  const del = await db.delete(leadCba).where(and(eq(leadCba.state, "new"), keep.length ? notInArray(leadCba.leadId, keep) : sql`true`)).returning({ id: leadCba.leadId });
  return { added, flagged: ok.length, cleared: del.length };
}

/** Businesses on this officer's lists found registered in CBA, waiting to be confirmed. */
export async function foundInCba(me: Me, limit = 200) {
  if (!me.beatIds.length) return [];
  return db.select({ leadId: leadCba.leadId, leadName: leads.name, leadAddress: leads.address, status: leads.status, mainCode: leadCba.mainCode,
    subCode: leadCba.subCode, name: leadCba.name, region: leadCba.region, cbaStatus: leadCba.status, score: leadCba.score, foundAt: leadCba.foundAt,
    address: emp.address, city: emp.city, ips: emp.ips, regDate: emp.regDate })
    .from(leadCba).innerJoin(leads, eq(leads.id, leadCba.leadId)).leftJoin(emp, eq(emp.id, leadCba.employerId))
    .where(and(eq(leadCba.state, "new"), inArray(leads.beatId, me.beatIds))).orderBy(desc(leadCba.foundAt)).limit(limit);
}

export async function foundCount(me: Me) {
  if (!me.beatIds.length) return 0;
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(leadCba).innerJoin(leads, eq(leads.id, leadCba.leadId))
    .where(and(eq(leadCba.state, "new"), inArray(leads.beatId, me.beatIds)));
  return Number(r?.n ?? 0);
}

export async function flagFor(leadId: number) {
  const [f] = await db.select({ mainCode: leadCba.mainCode, subCode: leadCba.subCode, name: leadCba.name, region: leadCba.region, cbaStatus: leadCba.status,
    score: leadCba.score, state: leadCba.state, foundAt: leadCba.foundAt, address: emp.address, city: emp.city, ips: emp.ips, regDate: emp.regDate })
    .from(leadCba).leftJoin(emp, eq(emp.id, leadCba.employerId)).where(eq(leadCba.leadId, leadId));
  return f ?? null;
}

/** The officer's answer: it's this employer (the business is marked Registered) or it isn't. */
export async function decideFlag(me: Me, leadId: number, yes: boolean) {
  const { applyPatch } = await import("./server");
  const [f] = await db.select().from(leadCba).where(eq(leadCba.leadId, leadId));
  if (!f) throw new Error("Nothing to confirm for this business.");
  const [l] = await db.select({ id: leads.id, beatId: leads.beatId, eobiNo: leads.eobiNo }).from(leads).where(eq(leads.id, leadId));
  if (!l || (me.role !== "admin" && !me.beatIds.includes(l.beatId))) throw new Error("Not allowed.");
  await db.update(leadCba).set({ state: yes ? "confirmed" : "dismissed", decidedAt: new Date(), decidedBy: me.id }).where(eq(leadCba.leadId, leadId));
  const code = f.subCode ? `${f.mainCode}/${f.subCode}` : f.mainCode;
  if (yes) {
    await applyPatch(me, leadId, { status: "registered", ...(l.eobiNo ? {} : { eobiNo: code }) } as never);
  }
  await db.insert(schema.activities).values({
    leadId, userId: me.id, kind: "note", outcome: yes ? "Registered in CBA" : "",
    note: yes ? `Confirmed registered in CBA: ${f.name}, code ${code}${f.region ? `, ${f.region}` : ""}.` : `Not the CBA employer ${f.name} (code ${code}).`,
    meta: { cba: { mainCode: f.mainCode, subCode: f.subCode, name: f.name, region: f.region }, ...(yes ? { confirmed: true } : { dismissed: true }) },
  });
  await db.update(leads).set({ updatedAt: new Date() }).where(eq(leads.id, leadId));
  return { ok: true };
}

/* ------------------------------------------------------------------ phones: our regions, changes only */

/**
 * Rows changed after `after` (a seq). From scratch (after = 0): our regions only. After that: every change,
 * with rows that left our regions or were removed sent as tombstones [id] so the phone drops them.
 */
export async function directoryChanges(after: number, limit: number) {
  const rows = await db.select({ id: emp.id, name: emp.name, mainCode: emp.mainCode, subCode: emp.subCode, address: emp.address, city: emp.city,
    ips: emp.ips, region: emp.region, status: emp.status, seq: emp.seq, ours: emp.ours, removed: emp.removed })
    .from(emp).where(after > 0 ? sql`${emp.seq} > ${after}` : sql`${emp.seq} > 0 and ${emp.ours} and not ${emp.removed}`)
    .orderBy(emp.seq).limit(limit);
  return rows.map((r) => r.ours && !r.removed
    ? [r.id, r.name, r.mainCode, r.subCode, r.address, r.city, r.ips ?? null, r.seq, r.region, r.status] as const
    : [r.id, null, null, null, null, null, null, r.seq] as const);
}

export async function directoryVersion() {
  const [r] = (await db.execute<{ seq: string; ours: number; at: string | null }>(sql`
    select coalesce(max(seq), 0)::text as seq, count(*) filter (where ours and not removed)::int as ours,
      (select max(finished_at) from eobi_syncs where status = 'done')::text as at from eobi_employers`)).rows;
  return { seq: Number(r?.seq ?? 0), ours: Number(r?.ours ?? 0), at: r?.at ? new Date(r.at).toISOString() : null };
}


