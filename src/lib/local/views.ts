"use client";
/**
 * The same data the server pages hand to the screens (lists, business page, Today), built from the phone's
 * copy. Kept next to those pages' queries in meaning: if a server page changes what it computes, change it here.
 */
import { getMeta, localDb, type LActivity, type LLead, type LNotice, type Meta } from "./db";
import { placeList, floorLabel } from "@/lib/places";
import { todayPK, daysBetween } from "@/lib/dates";

const CONTACT = new Set(["call_out", "call_in", "visit", "visit_in", "whatsapp", "info"]);

export type LocalData = {
  meta: Meta;
  leads: LLead[]; notices: LNotice[]; activities: LActivity[];
  campaigns: { id: number; beatId: number; name: string; fieldDefs: { key: string; label: string; type?: string }[]; createdAt: string }[];
  beats: { id: number; name: string; officeId: number }[];
  offices: { id: number; code: string; name: string; addressLines: string; phone: string; refPrefix: string; templateSet: string; signatoryDefault: string; nextRef: number }[];
  team: { id: number; name: string; color: string; phone: string | null }[];
  byLead: { notices: Map<number, LNotice[]>; acts: Map<number, LActivity[]> };
};

export async function loadLocal(): Promise<LocalData> {
  const db = await localDb();
  const [meta, leads, notices, activities, campaigns, beats, offices, team] = await Promise.all([
    getMeta(), db.getAll("leads"), db.getAll("notices"), db.getAll("activities"), db.getAll("campaigns"), db.getAll("beats"), db.getAll("offices"), db.getAll("team"),
  ]);
  const group = <T extends { leadId: number }>(xs: T[]) => { const m = new Map<number, T[]>(); for (const x of xs) { const a = m.get(x.leadId); if (a) a.push(x); else m.set(x.leadId, [x]); } return m; };
  return { meta, leads, notices, activities, campaigns, beats, offices, team, byLead: { notices: group(notices), acts: group(activities) } };
}

const person = (d: LocalData, id: number | null) => d.team.find((t) => t.id === id);

function lastContactOf(acts: LActivity[] | undefined) {
  let best: LActivity | null = null;
  const by = new Set<number>();
  for (const a of acts ?? []) {
    if (!CONTACT.has(a.kind)) continue;
    if (a.userId) by.add(a.userId);
    if (!best || a.at > best.at) best = a;
  }
  return { last: best ? { at: best.at, kind: best.kind, by: best.userId } : null, by: [...by] };
}

function reprintDefaults(d: LocalData) {
  const me = d.meta.me!;
  return { hasSignature: !!me.signatureDataUrl, footerName: me.footerName, footerCell: me.footerCell, showFooter: me.showFooter, team: d.team.map((t) => ({ id: t.id, name: t.name, phone: t.phone ?? "" })) };
}

/* ------------------------------------------------------------------ lists */

export function listProps(d: LocalData, sp: URLSearchParams) {
  const campaignId = sp.get("c") === "all" ? null : Number(sp.get("c")) || null;
  const rows = d.leads.filter((l) => (campaignId ? l.campaignId === campaignId : true));
  const leads = rows.map((l) => {
    const acts = d.byLead.acts.get(l.id);
    const lc = lastContactOf(acts);
    return {
      id: l.id, name: l.name, address: l.address, location: l.location, area: l.area, phones: l.phones, status: l.status, nextFollowUp: l.nextFollowUp,
      campaignId: l.campaignId, contactPerson: l.contactPerson, eobiNo: l.eobiNo, rowIndex: l.rowIndex, starred: l.starred, resolved: l.resolved,
      insuredPersons: l.insuredPersons, extra: l.extra ?? {}, planB: !!acts?.some((a) => a.outcome.includes("Plan B")),
      lastContact: lc.last, contactedBy: lc.by,
    };
  });
  const ids = new Set(rows.map((r) => r.id));
  return {
    leads,
    notices: d.notices.filter((n) => ids.has(n.leadId)).map((n) => ({ id: n.id, leadId: n.leadId, type: n.type, refNo: n.refNo, issueDate: n.issueDate, voided: n.voided })),
    unseen: [] as number[],
    campaigns: d.campaigns.map((c) => ({ id: c.id, name: c.name })),
    campaignId,
    initialQ: sp.get("q") ?? "",
    initialFilter: sp.get("filter") ?? "all",
    today: todayPK(),
    me: d.meta.me!.id,
    people: d.team.map((t) => ({ id: t.id, name: t.name, color: t.color })),
    reprint: reprintDefaults(d),
    defs: Object.fromEntries(d.campaigns.map((c) => [c.id, c.fieldDefs.map((f) => ({ key: f.key, label: f.label }))])),
  };
}

export function campaignCards(d: LocalData) {
  const today = todayPK();
  const cards = d.campaigns.map((c) => {
    const ls = d.leads.filter((l) => l.campaignId === c.id);
    const open = ls.filter((l) => !l.resolved);
    const st = (keys: string[]) => open.filter((l) => keys.includes(l.status)).length;
    const due = open.filter((l) => {
      if (!["letter1", "reminder1", "final"].includes(l.status)) return false;
      const last = (d.byLead.notices.get(l.id) ?? []).filter((n) => !n.voided).map((n) => n.issueDate).sort().pop();
      return !!last && daysBetween(last, today) >= 7;
    }).length;
    return {
      id: c.id, name: c.name, beat: d.beats.find((b) => b.id === c.beatId)?.name ?? "", sourceFile: null, createdAt: c.createdAt,
      total: open.length, resolved: ls.length - open.length, starred: open.filter((l) => l.starred).length,
      worked: st(["contacted", "info_collected"]), letters: st(["letter1", "reminder1", "final"]), showcause: st(["showcause", "escalate"]),
      registered: st(["reg_in_progress", "registered"]), due,
      contacted: open.filter((l) => d.byLead.acts.get(l.id)?.some((a) => CONTACT.has(a.kind))).length, unseen: 0,
    };
  });
  return { campaigns: cards, totalLeads: cards.reduce((a, c) => a + c.total, 0) };
}

/* ------------------------------------------------------------------ business page */

export function leadProps(d: LocalData, id: number) {
  const l = d.leads.find((x) => x.id === id);
  if (!l) return null;
  const me = d.meta.me!;
  const camp = d.campaigns.find((c) => c.id === l.campaignId);
  const beat = d.beats.find((b) => b.id === l.beatId);
  const office = d.offices.find((o) => o.id === beat?.officeId);
  const acts = (d.byLead.acts.get(id) ?? []).slice().sort((a, b) => b.at.localeCompare(a.at));
  const notices = (d.byLead.notices.get(id) ?? []).slice().sort((a, b) => a.issueDate.localeCompare(b.issueDate) || a.id - b.id);
  // same building, not yet contacted, carrying on up from this floor (like the server's sameBuilding)
  let nearby: { building: string; left?: number; next: { id: number; name: string; where: string }[] } | undefined;
  if (l.campaignId) {
    const rows = d.leads.filter((x) => x.campaignId === l.campaignId && !x.resolved);
    const places = placeList(rows);
    const mine = places.get(l.id);
    if (mine?.building) {
      const todo = rows.filter((r) => r.id !== l.id && places.get(r.id)!.building === mine.building && !d.byLead.acts.get(r.id)?.some((a) => CONTACT.has(a.kind)))
        .sort((a, b) => places.get(a.id)!.sort - places.get(b.id)!.sort || a.name.localeCompare(b.name));
      const ordered = [...todo.filter((p) => places.get(p.id)!.sort >= mine.sort), ...todo.filter((p) => places.get(p.id)!.sort < mine.sort)];
      nearby = { building: mine.building, left: todo.length, next: ordered.slice(0, 3).map((p) => { const u = places.get(p.id)!; return { id: p.id, name: p.name, where: [u.floor !== null ? floorLabel(u.floor) : "", u.suite ? `#${u.suite}` : ""].filter(Boolean).join(" · ") }; }) };
    } else nearby = { building: "", next: [] };
  }
  return {
    me: { id: me.id, name: me.name, color: me.color },
    today: todayPK(),
    lead: {
      id: l.id, name: l.name, address: l.address, location: l.location, area: l.area, category: l.category, contactPerson: l.contactPerson, phones: l.phones,
      businessStarted: l.businessStarted, insuredPersons: l.insuredPersons, eobiNo: l.eobiNo, status: l.status, nextFollowUp: l.nextFollowUp,
      followUpNote: l.followUpNote, extra: l.extra ?? {}, starred: l.starred, resolvedAt: l.resolved ? l.updatedAt : null, resolvedBy: null,
    },
    fieldDefs: (camp?.fieldDefs ?? []) as never,
    campaignName: camp?.name ?? "",
    notices: notices.map((n) => ({ id: n.id, type: n.type, refNo: n.refNo, issueDate: n.issueDate, voided: n.voided, batchId: n.batchId, signed: n.signed, footer: n.footer })),
    activities: acts.map((a) => ({ id: a.id, kind: a.kind, outcome: a.outcome, note: a.note, categories: a.meta?.categories ?? [], userId: a.userId, userName: person(d, a.userId)?.name ?? "Someone", userColor: person(d, a.userId)?.color ?? "#5B675F", at: a.at })),
    changes: [],
    seenAt: new Date().toISOString(),
    members: d.team.map((t) => ({ id: t.id, name: t.name, color: t.color })),
    office: office ? { name: office.name, refPrefix: office.refPrefix } : { name: "", refPrefix: "" },
    signoff: { name: me.footerName, cell: me.footerCell },
    waTemplate: me.waMessage,
    nearby,
    lastCheck: null,
    cbaOnline: false,
    reprint: reprintDefaults(d),
  };
}

/* ------------------------------------------------------------------ Today */

export function todayLocal(d: LocalData) {
  const today = todayPK();
  const due = d.leads.filter((l) => !l.resolved && l.nextFollowUp && l.nextFollowUp <= today && d.byLead.acts.get(l.id)?.some((a) => CONTACT.has(a.kind)))
    .map((l) => {
      const acts = d.byLead.acts.get(l.id) ?? [];
      const touch = acts.some((a) => a.kind === "visit" || a.kind === "visit_in") ? "person" : acts.some((a) => a.kind === "call_out" || a.kind === "call_in") ? "call" : "whatsapp";
      const lc = lastContactOf(acts).last;
      return { ...l, touch, lastKind: lc?.kind ?? null, lastAt: lc?.at ?? null };
    })
    .sort((a, b) => (a.nextFollowUp ?? "").localeCompare(b.nextFollowUp ?? ""));
  const recent = d.activities.filter((a) => a.kind !== "import").sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8)
    .map((a) => { const l = d.leads.find((x) => x.id === a.leadId); const u = person(d, a.userId); return { ...a, leadName: l?.name ?? "", userName: u?.name ?? "Someone", userColor: u?.color ?? "#5B675F" }; });
  return { today, due, recent, me: d.meta.me! };
}
