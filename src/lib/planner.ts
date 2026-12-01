/**
 * Visit planner: given how many visits an officer wants to make, pick businesses that sit close together:
 * one building if it can fill the day (walked floor by floor), then other buildings and shops in the same
 * area. Within that, businesses that most need a visit come first.
 */
import { floorLabel, NO_AREA, placeList, type Place } from "./places";

export type PlanInput = {
  id: number; name: string; address: string; location: string; area: string; status: string;
  nextFollowUp: string | null; starred: boolean; planB: boolean; insuredPersons: number | null;
  lastContactAt: string | null; lastOutcome: string[]; // categories of the latest call/visit
};
export type Why = "follow-up due" | "overdue" | "new" | "starred" | "Plan B" | "notice sent" | "big";
export type PlanLead = { id: number; name: string; status: string; suite: string | null; why: Why[]; score: number };
export type PlanFloor = { floor: number | null; label: string; leads: PlanLead[] };
export type PlanStop = { key: string; building: string; vicinity: string; floors: PlanFloor[]; count: number; left: number };
export type Plan = { stops: PlanStop[]; total: number; alternatives: { key: string; title: string; vicinity: string; count: number }[]; skipped: number };

const DONE = new Set(["registered", "reg_in_progress"]);
const DEAD = ["Closed / not found", "Below 5 employees", "Wrong number"];
const NOTICED = new Set(["letter1", "reminder1", "final", "showcause", "escalate"]);

/** How much a business needs a visit now. null = leave it out today. */
export function scoreLead(l: PlanInput, today: string): { score: number; why: Why[] } | null {
  if (DONE.has(l.status)) return null;
  if (l.lastOutcome.some((c) => DEAD.includes(c))) return null;
  const due = l.nextFollowUp && l.nextFollowUp <= today;
  // seen in the last 3 days and nothing due: give it a rest
  if (l.lastContactAt && !due && Date.parse(today) - Date.parse(l.lastContactAt.slice(0, 10)) < 3 * 864e5) return null;
  const why: Why[] = [];
  let score = 1;
  if (due) {
    const late = (Date.parse(today) - Date.parse(l.nextFollowUp!)) / 864e5;
    score += late > 3 ? 4 : 3; why.push(late > 3 ? "overdue" : "follow-up due");
  }
  if (!l.lastContactAt) { score += 2; why.push("new"); }
  if (l.starred) { score += 2; why.push("starred"); }
  if (l.planB) { score += 1; why.push("Plan B"); }
  if (NOTICED.has(l.status)) { score += 1; why.push("notice sent"); }
  if ((l.insuredPersons ?? 0) >= 10) { score += 1; why.push("big"); }
  return { score, why };
}

/**
 * Choose `take` businesses in one building spread over as few, adjacent floors as possible, while still
 * favouring the ones that most need a visit: try every band of consecutive floors that can supply enough,
 * score = needs met minus a cost per extra floor. Businesses whose floor isn't known go last.
 */
function pickFloors<T extends { score: number; p: Place }>(leads: T[], take: number): T[] {
  if (leads.length <= take) return leads;
  const known = leads.filter((l) => l.p.floor !== null), unknown = leads.filter((l) => l.p.floor === null);
  const floors = [...new Set(known.map((l) => l.p.floor!))].sort((a, b) => a - b);
  let best: T[] = [], bestVal = -Infinity;
  for (let i = 0; i < floors.length; i++) {
    for (let j = i; j < floors.length; j++) {
      const inBand = known.filter((l) => l.p.floor! >= floors[i] && l.p.floor! <= floors[j]).sort((a, b) => b.score - a.score);
      if (inBand.length < take && j < floors.length - 1) continue;
      const got = inBand.slice(0, take);
      const val = got.reduce((a, l) => a + l.score, 0) - 1.5 * (j - i) - 3 * Math.max(0, take - got.length);
      if (val > bestVal) { bestVal = val; best = got; }
      if (inBand.length >= take) break; // wider bands only add floors
    }
  }
  if (best.length < take) best = [...best, ...unknown.sort((a, b) => b.score - a.score).slice(0, take - best.length)];
  return best;
}

type Cluster = { key: string; building: string; vicinity: string; leads: (PlanLead & { p: Place })[] };

export function planVisits(rows: PlanInput[], n: number, today: string, anchor?: string): Plan {
  const places = placeList(rows);
  const clusters = new Map<string, Cluster>();
  let skipped = 0;
  for (const l of rows) {
    const s = scoreLead(l, today);
    if (!s) { skipped++; continue; }
    const p = places.get(l.id)!;
    // a building is one stop; shops not in a building are grouped by area (several short walks)
    const key = p.building ? `b:${p.building}` : `v:${p.vicinity}`;
    if (!clusters.has(key)) clusters.set(key, { key, building: p.building, vicinity: p.vicinity, leads: [] });
    clusters.get(key)!.leads.push({ id: l.id, name: l.name, status: l.status, suite: p.suite, why: s.why, score: s.score, p });
  }
  for (const c of clusters.values()) c.leads.sort((a, b) => b.score - a.score || a.p.sort - b.p.sort);
  const value = (c: Cluster, k: number) => c.leads.slice(0, k).reduce((a, l) => a + l.score, 0);
  // value of spending up to n visits here; buildings beat loose shops (no walking between doors)
  const worth = (c: Cluster) => value(c, n) * (c.building ? 1 : 0.6) * (c.vicinity === NO_AREA ? 0.5 : 1);
  const ranked = [...clusters.values()].sort((a, b) => worth(b) - worth(a));
  if (!ranked.length) return { stops: [], total: 0, alternatives: [], skipped };

  const first = (anchor && clusters.get(anchor)) || ranked[0];
  const chosen: { c: Cluster; take: number }[] = [];
  let left = n;
  const add = (c: Cluster) => { if (left <= 0 || chosen.some((x) => x.c === c)) return; const take = Math.min(left, c.leads.length); chosen.push({ c, take }); left -= take; };
  add(first);
  // fill up nearby: other buildings in the same area, then shops in that area, then the best of the rest
  const sameArea = ranked.filter((c) => c !== first && c.vicinity === first.vicinity && first.vicinity !== NO_AREA);
  sameArea.filter((c) => c.building).forEach(add);
  sameArea.filter((c) => !c.building).forEach(add);
  ranked.forEach(add);

  const stops: PlanStop[] = chosen.map(({ c, take }) => {
    // in a building, keep to a tight band of neighbouring floors; then walk it floor by floor, suite by suite
    const picked = (c.building ? pickFloors(c.leads, take) : c.leads.slice(0, take)).sort((a, b) => a.p.sort - b.p.sort || a.name.localeCompare(b.name));
    const floors: PlanFloor[] = [];
    for (const l of picked) {
      const f = c.building ? l.p.floor : null;
      let fl = floors.find((x) => x.floor === f);
      if (!fl) { fl = { floor: f, label: c.building ? floorLabel(f) : "", leads: [] }; floors.push(fl); }
      fl.leads.push({ id: l.id, name: l.name, status: l.status, suite: l.suite, why: l.why, score: l.score });
    }
    return { key: c.key, building: c.building, vicinity: c.vicinity, floors, count: picked.length, left: c.leads.length - picked.length };
  });
  const alternatives = ranked.filter((c) => c !== first && c.leads.length >= Math.min(3, n)).slice(0, 4)
    .map((c) => ({ key: c.key, title: c.building || c.vicinity, vicinity: c.building ? c.vicinity : "Not in a building", count: c.leads.length }));
  return { stops, total: stops.reduce((a, s) => a + s.count, 0), alternatives, skipped };
}
