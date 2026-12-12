import "server-only";
/**
 * Old notices for a business that was dealt with before it was in the app: all four letters at once,
 * dated in the past. Defaults are chosen to read like real dispatch-register entries:
 *  - dates spaced like a real chain (each letter's reply window plus a few days), weekdays only, never
 *    back to back, ending a couple of weeks before today;
 *  - ref nos. borrowed from the region's own register around each date (letters really issued then),
 *    so they're never a run of consecutive numbers; repeating a number is fine, the serial is not touched.
 */
import { eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Me } from "./session";
import { loadLeadFor, applyPatch } from "./server";
import { refreshFollowUp } from "./notices";
import { LETTER_ORDER, letterOf, type LetterKey } from "./constants";
import { statusAfterLetter } from "./letters";
import { addDays, todayPK } from "./dates";

const { notices, noticeBatches, activities, beats, offices } = schema;

/** A small seeded random, so the same business gets the same suggestion each time the screen opens. */
function rng(seed: number) {
  let s = (seed * 2654435761) % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
/** Saturday / Sunday → the Friday before (offices are shut at the weekend). */
function weekday(d: string) {
  const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
  return dow === 6 ? addDays(d, -1) : dow === 0 ? addDays(d, -2) : d;
}

export async function planBackfill(me: Me, leadId: number) {
  const lead = await loadLeadFor(me, leadId);
  const [beat] = await db.select().from(beats).where(eq(beats.id, lead.beatId));
  const [office] = beat ? await db.select().from(offices).where(eq(offices.id, beat.officeId)) : [];
  const have = (await db.select().from(notices).where(eq(notices.leadId, leadId))).filter((n) => !n.voided);
  const today = todayPK();
  const rand = rng(leadId);

  // ---- dates: keep letters already on record; fill the rest around them
  const fixed = new Map<LetterKey, string>(have.map((n) => [n.type as LetterKey, n.issueDate]));
  const dates = new Map<LetterKey, string>(fixed);
  const gap = (k: LetterKey) => letterOf(k).replyDays + 3 + Math.floor(rand() * 7); // reply window + 3–9 days
  const idx = (k: LetterKey) => LETTER_ORDER.indexOf(k);
  const lastFixed = [...fixed.keys()].sort((a, b) => idx(b) - idx(a))[0];
  if (!fixed.size) {
    // nothing on record: the chain ends 10–20 days ago, and runs backwards from there
    let d = weekday(addDays(today, -(10 + Math.floor(rand() * 11))));
    for (let i = LETTER_ORDER.length - 1; i >= 0; i--) {
      const k = LETTER_ORDER[i];
      dates.set(k, d);
      if (i) d = weekday(addDays(d, -gap(LETTER_ORDER[i - 1])));
    }
  } else {
    // after the last letter on record: forward, ending a few days before today. If a normal chain doesn't fit
    // in the time since, the gaps are shrunk in proportion (never under 2 days where there's room)
    const after = LETTER_ORDER.slice(idx(lastFixed) + 1);
    if (after.length) {
      const start = dates.get(lastFixed)!;
      const room = dayDiff(start, addDays(today, -2));
      const ideal = after.map((_, j) => gap(j ? after[j - 1] : lastFixed));
      const total = ideal.reduce((a, b) => a + b, 0);
      const gaps = total <= room ? ideal : ideal.map((g) => Math.max(room >= 2 * after.length ? 2 : 1, Math.floor((room * g) / total)));
      let prev = start;
      after.forEach((k, j) => {
        let d = weekday(addDays(prev, gaps[j]));
        if (d <= prev) d = addDays(prev, 1);
        dates.set(k, d);
        prev = d;
      });
    }
    // before / between letters on record: backward from the next known date
    for (let i = LETTER_ORDER.length - 1; i >= 0; i--) {
      const k = LETTER_ORDER[i];
      if (dates.has(k)) continue;
      const next = LETTER_ORDER.slice(i + 1).map((x) => dates.get(x)).find(Boolean)!;
      const prevKnown = LETTER_ORDER.slice(0, i).reverse().map((x) => dates.get(x)).find(Boolean);
      let d = weekday(addDays(next, -gap(k)));
      if (prevKnown && d <= prevKnown) d = weekday(addDays(prevKnown, Math.max(2, Math.floor(dayDiff(prevKnown, next) / 2))));
      dates.set(k, d);
    }
  }

  // ---- ref nos.: from the region's register around each date
  const hist = office ? (await db.execute<{ d: string; r: string }>(sql`
    select n.issue_date::text as d, (substring(n.ref_no from '([0-9]+)[[:space:]]*$'))::bigint::text as r
    from notices n join leads l on l.id = n.lead_id join beats b on b.id = l.beat_id
    where b.office_id = ${office.id} and not n.voided and n.ref_no ~ '[0-9]+[[:space:]]*$'`)).rows.map((x) => ({ d: x.d, r: Number(x.r) })) : [];
  const top = hist.reduce((m, h) => Math.max(m, h.r), 0) || Math.max(1, (office?.nextRef ?? 1) - 1);
  const used = new Set<number>();
  const refFor = (d: string) => {
    const near = hist.filter((h) => Math.abs(dayDiff(h.d, d)) <= 2);
    let r: number;
    if (near.length) r = near[Math.floor(rand() * near.length)].r;
    else {
      const before = hist.filter((h) => h.d < d).sort((a, b) => b.d.localeCompare(a.d))[0];
      const after = hist.filter((h) => h.d > d).sort((a, b) => a.d.localeCompare(b.d))[0];
      if (before && after) r = Math.round(before.r + ((after.r - before.r) * dayDiff(before.d, d)) / Math.max(1, dayDiff(before.d, after.d)));
      else if (after) r = after.r - Math.round(dayDiff(d, after.d) * 2);       // about two letters a day before the earliest known
      else if (before) r = before.r + Math.round(dayDiff(before.d, d) * 2);
      else r = (office?.nextRef ?? 1000) - Math.round(dayDiff(d, today) * 2);
      r += Math.floor(rand() * 9) - 4; // not a tidy number
    }
    if (r > top) r = top - 2 - Math.floor(rand() * 12);
    r = Math.max(1, r);
    while (used.has(r)) r += r + 9 > top ? -(3 + Math.floor(rand() * 6)) : 3 + Math.floor(rand() * 6); // different letters of one business: different numbers
    used.add(r);
    return String(r);
  };

  // a business's letters go up the register with their dates: keep each suggestion between the letter before
  // and the one after (or the register's last number), not right next to either
  const num = (r: string) => Number(/(\d+)\s*$/.exec(r)?.[1] ?? NaN);
  function inOrder<T extends { onRecord: unknown; ref: string }>(rows: T[]) {
    rows.forEach((row, i) => {
      if (row.onRecord) return;
      const low = Math.max(0, ...rows.slice(0, i).map((x) => num(x.ref)).filter(Number.isFinite));
      const nextOn = rows.slice(i + 1).find((x) => x.onRecord);
      const high = nextOn ? num(nextOn.ref) : top;
      const r = num(row.ref);
      if (r > low + 1 && r < high - 1) return;
      const span = high - low;
      if (span >= 6) {
        const left = rows.slice(i + 1, nextOn ? rows.indexOf(nextOn) : rows.length).length; // letters still to place below high
        const step = Math.max(3, Math.floor(span / (left + 2)));
        row.ref = String(low + 2 + Math.floor(rand() * Math.max(1, Math.min(step, span - 4))));
      } else row.ref = String(Math.max(1, Math.min(r, high)));
    });
    return rows;
  }

  return {
    lead: { id: lead.id, name: lead.name, status: lead.status },
    prefix: office?.refPrefix ?? "",
    today,
    lastUsed: top,
    rows: inOrder(LETTER_ORDER.map((k) => {
      const on = have.find((n) => n.type === k);
      return { type: k, label: letterOf(k).label, onRecord: on ? { date: on.issueDate, ref: on.refNo } : null, date: dates.get(k)!, ref: on ? on.refNo : refFor(dates.get(k)!) };
    })),
  };
}

export type BackfillInput = { items: { type: LetterKey; issueDate: string; refNo: string }[] };

/** Save the chosen old letters (each with its own date and ref no.). The office serial is left alone. */
export async function saveBackfill(me: Me, leadId: number, input: BackfillInput) {
  const lead = await loadLeadFor(me, leadId);
  const today = todayPK();
  const have = (await db.select().from(notices).where(eq(notices.leadId, leadId))).filter((n) => !n.voided);
  const items = input.items.filter((i) => LETTER_ORDER.includes(i.type));
  if (!items.length) throw new Error("Choose at least one letter.");
  for (const i of items) {
    if (have.some((n) => n.type === i.type)) throw new Error(`${letterOf(i.type).label} is already on record.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(i.issueDate) || i.issueDate > today) throw new Error(`${letterOf(i.type).label}: pick a date in the past.`);
    if (!String(i.refNo).trim()) throw new Error(`${letterOf(i.type).label}: enter its ref. no.`);
  }
  // the chain must read in order: each letter on or after the one before it
  const chain = [...have.map((n) => ({ type: n.type as LetterKey, d: n.issueDate })), ...items.map((i) => ({ type: i.type, d: i.issueDate }))]
    .sort((a, b) => LETTER_ORDER.indexOf(a.type) - LETTER_ORDER.indexOf(b.type));
  for (let k = 1; k < chain.length; k++) {
    if (chain[k].d < chain[k - 1].d) throw new Error(`${letterOf(chain[k].type).label} is dated before ${letterOf(chain[k - 1].type).label}.`);
  }
  const [beat] = await db.select().from(beats).where(eq(beats.id, lead.beatId));
  const latest = items.map((i) => i.issueDate).sort().pop()!;
  const [batch] = await db.insert(noticeBatches).values({
    officeId: beat.officeId, beatId: lead.beatId, createdBy: me.id, issueDate: latest,
    // nothing on record for signature / area officer: like letters recorded from paper, they're added when printed
    officerName: "", officerCell: "", signedBy: null,
  }).returning();
  const made = await db.insert(notices).values(items.map((i) => ({ leadId, batchId: batch.id, type: i.type, refNo: String(i.refNo).trim(), issueDate: i.issueDate, createdBy: me.id })))
    .returning({ id: notices.id, type: notices.type, refNo: notices.refNo, issueDate: notices.issueDate });
  await db.insert(activities).values(made.map((n) => ({
    leadId, userId: me.id, kind: "notice", outcome: letterOf(n.type).label,
    note: `Ref ${n.refNo} · ${n.issueDate.split("-").reverse().join("/")} · old letter, added ${today.split("-").reverse().join("/")}`,
    meta: { noticeId: n.id, backdated: true },
  })));
  // status follows the furthest letter now on record; the follow-up follows the latest one
  let status = lead.status;
  for (const k of LETTER_ORDER) if (chain.some((c) => c.type === k)) status = statusAfterLetter(status, k);
  if (status !== lead.status) await applyPatch(me, leadId, { status });
  await refreshFollowUp(me, leadId);
  return { batchId: batch.id, ids: made.map((n) => n.id) };
}
