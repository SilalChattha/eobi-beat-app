/**
 * Back-fills letter history from paper records (e.g. the 167 show-cause notices of 16/11/2026),
 * so those businesses start with their full chain: letter → reminders → show cause.
 *
 *   npm run seed:history -- --beat "Beat D" [--file scripts/history-2026-11-16.json]
 *
 * Safe to run twice: existing businesses are matched by name, and letters already recorded are skipped.
 */
import "dotenv/config";
import { config } from "dotenv";
import fs from "fs";
import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { and, eq, sql } from "drizzle-orm";
import * as schema from "../src/db/schema";

config({ path: ".env.local" });

type Ref = { refNo: string; issueDate: string } | null;
type Rec = { name: string; address: string; letter1: Ref; reminder1: Ref; final: Ref; showcause: Ref; officer: string };

const BUILDINGS: [RegExp, string][] = [
  [/s[ia]d+[iu]q[ue]*\s*trade/i, "Siddique Trade Center"],
  [/al[\s-]*hafeez\s*heights?/i, "Al Hafeez Heights"],
  [/al[\s-]*hafeez\s*tower/i, "Al Hafeez Tower"],
  [/askari\s*corporate/i, "Askari Corporate Tower"],
  [/city\s*tower/i, "City Tower"],
  [/mm\s*tower/i, "MM Tower"],
  [/vogue\s*tower/i, "Vogue Towers"],
  [/capital\s*tower/i, "Capital Tower"],
  [/xinhua/i, "Xinhua Mall"],
  [/raja\s*cent/i, "Raja Center"],
];

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };

function areaFromAddress(a: string) {
  const parts = a.split(",").map((p) => p.trim()).filter((p) => p && !/^(lahore|pakistan)\.?$/i.test(p));
  const last = parts[parts.length - 1] ?? "";
  return /^\W*\d/.test(last) && parts.length > 1 ? parts[parts.length - 2] : last;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Set DATABASE_URL in .env.local first");
  const db = drizzle(neon(url), { schema });
  const file = arg("file", "scripts/history-2026-11-16.json");
  const beatName = arg("beat", "Beat D");
  const recs: Rec[] = JSON.parse(fs.readFileSync(file, "utf8"));

  const [beat] = await db.select().from(schema.beats).where(eq(schema.beats.name, beatName));
  if (!beat) throw new Error(`No beat called "${beatName}". Create it in Admin first, or pass --beat.`);
  const [admin] = await db.select().from(schema.users).where(eq(schema.users.role, "admin")).limit(1);

  const campName = "Show-cause batch 16 Nov 2026";
  let [camp] = await db.select().from(schema.campaigns).where(and(eq(schema.campaigns.beatId, beat.id), eq(schema.campaigns.name, campName)));
  if (!camp) {
    [camp] = await db.insert(schema.campaigns).values({
      beatId: beat.id, name: campName, sourceFile: "All_Show_Cause_Notices_16-11-2026.pdf", createdBy: admin?.id ?? null,
      columns: [{ header: "M/S", target: "name" }, { header: "Address", target: "address" }, { header: "Building", target: "location" }],
    }).returning();
  }

  let created = 0, matched = 0, letters = 0;
  for (const [i, r] of recs.entries()) {
    const name = r.name.replace(/\s+/g, " ").trim();
    let [lead] = await db.select().from(schema.leads).where(and(eq(schema.leads.beatId, beat.id), sql`lower(${schema.leads.name}) = lower(${name})`));
    if (!lead) {
      const location = BUILDINGS.find(([re]) => re.test(r.address))?.[1] ?? "";
      [lead] = await db.insert(schema.leads).values({
        beatId: beat.id, campaignId: camp.id, name, address: r.address, location, area: areaFromAddress(r.address), rowIndex: i + 1, status: "not_visited",
      }).returning();
      created++;
    } else matched++;

    const existing = await db.select().from(schema.notices).where(eq(schema.notices.leadId, lead.id));
    for (const type of ["letter1", "reminder1", "final", "showcause"] as const) {
      const ref = r[type];
      if (!ref || existing.some((e) => e.type === type && e.refNo === ref.refNo)) continue;
      await db.insert(schema.notices).values({ leadId: lead.id, type, refNo: ref.refNo, issueDate: ref.issueDate, createdBy: admin?.id ?? null });
      letters++;
    }
    if (r.showcause && !["reg_in_progress", "registered", "not_applicable"].includes(lead.status)) {
      const due = new Date(r.showcause.issueDate + "T00:00:00Z"); due.setUTCDate(due.getUTCDate() + 7);
      await db.update(schema.leads).set({ status: "showcause", nextFollowUp: lead.nextFollowUp ?? due.toISOString().slice(0, 10) }).where(eq(schema.leads.id, lead.id));
    }
    if (!existing.length) {
      await db.insert(schema.activities).values({
        leadId: lead.id, userId: admin?.id ?? null, kind: "import", outcome: "Letter history added",
        note: `From paper records${r.officer ? ` (area officer ${r.officer})` : ""}: ${["letter1", "reminder1", "final", "showcause"].filter((t) => r[t as keyof Rec]).map((t) => (r[t as keyof Rec] as { refNo: string }).refNo).join(" → ")}`,
      });
    }
  }
  console.log(`Done. ${created} businesses added, ${matched} matched existing, ${letters} letters recorded.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
