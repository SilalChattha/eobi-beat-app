import { PGlite } from "@electric-sql/pglite";
const db = new PGlite("/tmp/dbcopy");
const r = await db.query(`select a.lead_id, a.outcome, a.meta, pg_typeof(a.meta) t from activities a where a.outcome like '%Plan%' or a.meta::text like '%Plan%' order by id desc limit 3`);
console.log(JSON.stringify(r.rows, null, 1));
const r2 = await db.query(`select l.id, l.name, exists (select 1 from activities a where a.lead_id = l.id and a.outcome like '%Plan B%') pb from leads l where l.name ilike 'alpha%'`);
console.log(r2.rows);
