"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cameBack } from "./NavDepth";
import Link from "next/link";
import { Icon } from "./Icon";
import { StatusPill } from "./ui";
import { CampaignTitle } from "./CampaignTitle";
import { BulkFlags } from "./BulkFlags";
import { nextLetter, type NoticeLite } from "@/lib/letters";
import { ReprintSent } from "./ReprintSent";
import type { ReprintDefaults } from "./ReprintOptions";
import { letterOf } from "@/lib/constants";
import { daysBetween, niceDate, timeAgo } from "@/lib/dates";
import { floorLabel, NO_AREA, placeList } from "@/lib/places";
import { columns, describe, matches, NO_TARGETS, num, reader, ruleSet, type FieldDefLite, type Targets } from "@/lib/targets";
import { TargetsSheet } from "./TargetsSheet";
import { useLocalMode } from "@/lib/local/mode";

const TITLES: Record<string, string> = { due: "Letters due", unseen: "New from team", followup: "Follow-ups due" };
const COLS = "lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_150px_120px_90px]";
const COLS_SEL = "lg:grid-cols-[24px_minmax(0,2.2fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_150px_120px_90px]";

type Row = {
  id: number; name: string; address: string; location: string; area: string; phones: string; status: string;
  nextFollowUp: string | null; campaignId: number | null; contactPerson: string; eobiNo: string; rowIndex: number;
  starred: boolean; resolved: boolean; planB: boolean; insuredPersons: number | null; extra: Record<string, string>;
  lastContact: { at: string; kind: string; by: number | null } | null; contactedBy: number[];
};

const CONTACT_WORD: Record<string, string> = { call_out: "Called", call_in: "They called", visit: "Visited", visit_in: "They visited us", whatsapp: "WhatsApp", info: "Info received" };

type GroupBy = "building" | "area" | "none";
type Sub = { key: string; label: string; rows: number[] };
type Group = { key: string; title: string; sub: string; ids: number[]; subs: Sub[] };

const FILTERS: { key: string; label: string }[] = [
  { key: "all", label: "All" },
  { key: "starred", label: "★ Starred" },
  { key: "contacted", label: "Contacted" },
  { key: "uncontacted", label: "Not contacted" },
  { key: "planb", label: "Plan B" },
  { key: "due", label: "Letter due" },
  { key: "unseen", label: "New from team" },
  { key: "followup", label: "Follow-up due" },
  { key: "not_visited", label: "Not visited" },
  { key: "letters", label: "Letters" },
  { key: "showcause", label: "Show Cause" },
  { key: "needs_verification", label: "Verify" },
  { key: "registered", label: "Registered" },
  { key: "resolved", label: "Resolved" },
];

export function LeadsList({ leads, notices, unseen, campaigns, campaignId, initialQ, initialFilter, today, me, people, reprint, defs = {} }: {
  leads: Row[]; notices: (NoticeLite & { id: number; leadId: number })[]; unseen: number[]; campaigns: { id: number; name: string }[];
  campaignId: number | null; initialQ: string; initialFilter: string; today: string;
  me: number; people: { id: number; name: string; color: string }[]; reprint: ReprintDefaults; defs?: Record<number, FieldDefLite[]>;
}) {
  const localMode = useLocalMode();
  // High-value targets: rank / filter by any column of the uploaded sheet; remembered per list on this device
  const tKey = `beat-targets:${campaignId ?? "all"}`;
  const [targets, setTargetsState] = useState<Targets>(NO_TARGETS);
  const [tSheet, setTSheet] = useState(false);
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(tKey) ?? "null"); if (v && Array.isArray(v.rules)) setTargetsState(v); } catch { /* none */ } }, [tKey]);
  const setTargets = (t: Targets) => { setTargetsState(t); try { localStorage.setItem(tKey, JSON.stringify(t)); } catch { /* full */ } };
  const read = useMemo(() => reader(defs), [defs]);
  const cols = useMemo(() => columns(leads.filter((l) => !l.resolved), defs), [leads, defs]);
  const tRules = useMemo(() => (targets.on ? targets.rules.filter(ruleSet) : []), [targets]);
  const rankCol = targets.on && targets.rank && cols.some((c) => c.id === targets.rank) ? targets.rank : null;
  const rankLabel = rankCol ? cols.find((c) => c.id === rankCol)?.label ?? "" : "";
  const value = useMemo(() => {
    const m = new Map<number, number | null>();
    if (rankCol) for (const l of leads) m.set(l.id, num(read(l, rankCol)));
    return m;
  }, [leads, rankCol, read]);
  const person = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  // "Contacted" can be narrowed to the ones I contacted myself
  const [mine, setMine] = useState(false);
  const [q, setQ] = useState(initialQ);
  const [filter, setFilter] = useState(initialFilter);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [limit, setLimit] = useState(250);

  const byLead = useMemo(() => {
    const m = new Map<number, NoticeLite[]>();
    notices.forEach((n) => { if (!m.has(n.leadId)) m.set(n.leadId, []); m.get(n.leadId)!.push(n); });
    return m;
  }, [notices]);
  const unseenSet = useMemo(() => new Set(unseen), [unseen]);

  // where each business is: building (spellings merged), floor/suite, vicinity
  const places = useMemo(() => placeList(leads), [leads]);
  const counts = useMemo(() => {
    const b = new Map<string, number>(), v = new Map<string, number>(), a = new Map<string, number>();
    for (const p of places.values()) { a.set(p.vicinity, (a.get(p.vicinity) ?? 0) + 1); if (p.building) b.set(p.building, (b.get(p.building) ?? 0) + 1); else v.set(p.vicinity, (v.get(p.vicinity) ?? 0) + 1); }
    return { b, v, a };
  }, [places]);
  const [groupBy, setGroupByState] = useState<GroupBy>("building");
  const setGroupBy = (g: GroupBy) => { setGroupByState(g); try { localStorage.setItem("beat-groupby", g); } catch {} };

  const enriched = useMemo(() => leads.map((l) => {
    const ns = byLead.get(l.id) ?? [];
    const nx = l.resolved ? { type: null } : nextLetter(ns, l.status);
    const last = ns.filter((n) => !n.voided).sort((a, b) => b.issueDate.localeCompare(a.issueDate))[0];
    // "due" = a letter went out a week or more ago and nothing has followed it
    const letterDue = !l.resolved && !!nx.type && !!last && daysBetween(last.issueDate, today) >= 7;
    return { ...l, next: nx.type, refs: ns.map((n) => n.refNo).join(" "), letterDue, unseen: unseenSet.has(l.id) };
  }), [leads, byLead, unseenSet, today]);

  const base = useMemo(() => {
    const term = q.trim().toLowerCase();
    const digits = term.replace(/\D/g, "");
    return enriched.filter((l) => {
      if (term) {
        const hay = `${l.name} ${l.address} ${l.location} ${l.area} ${l.contactPerson} ${l.eobiNo}`.toLowerCase();
        const hit = hay.includes(term) || (digits.length >= 3 && (l.phones.replace(/\D/g, "").includes(digits) || l.refs.split(" ").includes(digits)));
        if (!hit) return false;
      }
      // resolved businesses only appear under the Resolved filter (or when searched for)
      if (filter === "resolved") return l.resolved;
      if (l.resolved && !term) return false;
      switch (filter) {
        case "starred": return l.starred;
        case "planb": return l.planB;
        case "contacted": return !!l.lastContact && (!mine || (l.contactedBy ?? []).map(Number).includes(me));
        case "uncontacted": return !l.lastContact;
        case "due": return l.letterDue;
        case "unseen": return l.unseen;
        case "followup": return !!l.nextFollowUp && l.nextFollowUp <= today;
        case "letters": return ["letter1", "reminder1", "final"].includes(l.status);
        case "registered": return ["registered", "reg_in_progress"].includes(l.status);
        case "all": return true;
        default: return l.status === filter;
      }
    });
  }, [enriched, q, filter, today, mine, me]);
  const countTargets = useMemo(() => (t: Targets) => base.filter((l) => matches(l, t.rules.filter(ruleSet), read)).length, [base, read]);

  const shown = useMemo(() => {
    const val = (id: number) => value.get(id) ?? -Infinity;
    return base.filter((l) => !tRules.length || matches(l, tRules, read)).sort((a, b) => {
      const pa = places.get(a.id)!, pb = places.get(b.id)!;
      if (groupBy === "none") return (rankCol ? val(b.id) - val(a.id) : 0) || a.name.localeCompare(b.name);
      const unk = (p: typeof pa) => Number(p.vicinity === NO_AREA);
      if (groupBy === "building") // biggest buildings first, then businesses not in a building by area, "Area not known" last
        return Number(!pa.building) - Number(!pb.building)
          || (pa.building ? (counts.b.get(pb.building) ?? 0) - (counts.b.get(pa.building) ?? 0) || pa.building.localeCompare(pb.building)
            : unk(pa) - unk(pb) || (counts.v.get(pb.vicinity) ?? 0) - (counts.v.get(pa.vicinity) ?? 0) || pa.vicinity.localeCompare(pb.vicinity))
          || pa.sort - pb.sort || a.name.localeCompare(b.name);
      // by area: biggest areas first; inside, biggest buildings first, then those not in a building
      return unk(pa) - unk(pb) || (counts.a.get(pb.vicinity) ?? 0) - (counts.a.get(pa.vicinity) ?? 0) || pa.vicinity.localeCompare(pb.vicinity)
        || Number(!pa.building) - Number(!pb.building) || (counts.b.get(pb.building) ?? 0) - (counts.b.get(pa.building) ?? 0) || pa.building.localeCompare(pb.building)
        || pa.sort - pb.sort || a.name.localeCompare(b.name);
    });
  }, [base, tRules, read, places, groupBy, counts, rankCol, value]);

  /** Building mode: building → floors. Area mode: vicinity → buildings. Businesses outside a building group by vicinity. */
  const groupList = useMemo<Group[]>(() => {
    if (groupBy === "none") return [{ key: "all", title: "", sub: "", ids: shown.map((l) => l.id), subs: [] }];
    const out = new Map<string, Group>();
    for (const l of shown) {
      const p = places.get(l.id)!;
      let gk: string, title: string, sub: string, sk: string, sl: string;
      if (groupBy === "building") {
        gk = p.building ? `b:${p.building}` : `v:${p.vicinity}`;
        title = p.building || p.vicinity;
        sub = p.building ? p.vicinity : "Not in a building";
        sk = p.building ? String(p.floor) : "";
        sl = p.building ? floorLabel(p.floor) : "";
      } else {
        gk = `v:${p.vicinity}`; title = p.vicinity; sub = "";
        sk = p.building || "~"; sl = p.building || "Not in a building";
      }
      if (!out.has(gk)) out.set(gk, { key: gk, title, sub, ids: [], subs: [] });
      const g = out.get(gk)!;
      g.ids.push(l.id);
      if (sk) {
        let s2 = g.subs.find((x) => x.key === sk);
        if (!s2) { s2 = { key: sk, label: sl, rows: [] }; g.subs.push(s2); }
        s2.rows.push(l.id);
      }
    }
    // a building with one floor (or floors unknown) doesn't need floor headings
    for (const g of out.values()) if (g.subs.length === 1 && (groupBy === "building" || g.subs[0].key === "~")) g.subs = [];
    // ranked: the buildings / areas worth most come first (floors inside keep their walking order)
    if (rankCol) return [...out.values()].sort((a, b) => groupValue(b.ids) - groupValue(a.ids));
    return [...out.values()];
  }, [shown, places, groupBy, rankCol]); // eslint-disable-line react-hooks/exhaustive-deps
  function groupValue(ids: number[]) { return ids.reduce((s, id) => s + (value.get(id) ?? 0), 0); }
  const byId = useMemo(() => new Map(enriched.map((l) => [l.id, l])), [enriched]);
  const rowsOf = (ids: number[]) => ids.map((id) => byId.get(id)!).filter(Boolean);
  // show a page at a time: cut the grouped list after `limit` rows
  // closed groups/floors, remembered per grouping; everything opens while searching
  const [closed, setClosedState] = useState<Set<string>>(new Set());

  /*
   * Coming back to this list keeps your place: the search, filter, "contacted by me", rows shown and scroll
   * position are kept per list for this session, and restored only after the list has its grouping and
   * closed groups, so the page is the same height as when you left. Opening a list afresh starts at the top.
   */
  const viewKey = useRef("");
  const [ready, setReady] = useState(false);
  const scrollTo = useRef<number | null>(null);
  useLayoutEffect(() => {
    viewKey.current = `beat-view:${window.location.pathname}${window.location.search}`;
    try {
      const g = localStorage.getItem("beat-groupby") as GroupBy | null;
      if (g) setGroupByState(g);
      setClosedState(new Set(JSON.parse(localStorage.getItem("beat-closed") || "[]")));
      const v = JSON.parse(sessionStorage.getItem(viewKey.current) ?? "null") as { q: string; filter: string; mine: boolean; limit: number; y: number } | null;
      if (v && cameBack()) {
        setQ(v.q); setFilter(v.filter); setMine(v.mine); setLimit(Math.max(250, v.limit)); scrollTo.current = v.y;
      }
    } catch { /* storage unavailable */ }
    setReady(true);
  }, []);
  // put the scroll back once the restored list is on screen (waiting for it to be tall enough)
  useEffect(() => {
    if (!ready || scrollTo.current === null) return;
    const y = scrollTo.current;
    scrollTo.current = null;
    // the browser and the router may also try to set the scroll as the page comes back; hold ours for a
    // moment (re-applying it if something moves it), and let go the moment the officer touches or scrolls
    let stop = false;
    const until = Date.now() + 1500;
    const release = () => { stop = true; };
    const opts = { passive: true, once: true } as const;
    window.addEventListener("touchstart", release, opts);
    window.addEventListener("wheel", release, opts);
    window.addEventListener("keydown", release, { once: true });
    const go = () => {
      if (stop) return;
      if (Math.abs(window.scrollY - y) > 2) window.scrollTo(0, y);
      if (Date.now() < until) requestAnimationFrame(go);
    };
    requestAnimationFrame(go);
    return () => { stop = true; window.removeEventListener("touchstart", release); window.removeEventListener("wheel", release); window.removeEventListener("keydown", release); };
  }, [ready]);
  // remember where we are (on scroll, and when anything that changes the list changes)
  const latest = useRef({ q, filter, mine, limit });
  latest.current = { q, filter, mine, limit };
  useEffect(() => {
    if (!ready) return;
    let t = 0;
    // only while this list is the page showing (leaving it scrolls the next page to the top: don't keep that)
    const save = () => {
      if (`beat-view:${window.location.pathname}${window.location.search}` !== viewKey.current) return;
      try { sessionStorage.setItem(viewKey.current, JSON.stringify({ ...latest.current, y: Math.round(window.scrollY) })); } catch { /* full */ }
    };
    const onScroll = () => { if (!t) t = window.setTimeout(() => { t = 0; save(); }, 200); };
    save();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); if (t) clearTimeout(t); save(); };
  }, [ready, q, filter, mine, limit]);
  const saveClosed = (n: Set<string>) => { setClosedState(n); try { localStorage.setItem("beat-closed", JSON.stringify([...n].slice(-500))); } catch {} };
  const ck = (k: string) => `${groupBy}|${k}`;
  const searching = q.trim().length > 0;
  const isClosed = (k: string) => !searching && closed.has(ck(k));
  const flip = (k: string) => { const n = new Set(closed); if (n.has(ck(k))) n.delete(ck(k)); else n.add(ck(k)); saveClosed(n); };
  const anyOpen = groupList.some((g) => !isClosed(g.key));
  const setAll = (close: boolean) => {
    const n = new Set([...closed].filter((k) => !k.startsWith(`${groupBy}|`)));
    if (close) groupList.forEach((g) => n.add(ck(g.key)));
    saveClosed(n);
  };

  const visible = useMemo(() => {
    let left = limit;
    const res: Group[] = [];
    for (const g of groupList) {
      if (left <= 0) break;
      if (!searching && closed.has(`${groupBy}|${g.key}`)) { res.push(g); continue; } // a closed group takes no room on the page
      const ids = g.ids.slice(0, left);
      left -= ids.length;
      res.push({ ...g, ids, subs: g.subs.map((x) => ({ ...x, rows: x.rows.filter((id) => ids.includes(id)) })).filter((x) => x.rows.length) });
    }
    return res;
  }, [groupList, limit, closed, searching, groupBy]);

  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allIn = (rows: { id: number }[]) => rows.length > 0 && rows.every((r) => sel.has(r.id));
  /** Select every row given, or clear them if they're all already selected. */
  const toggleMany = (rows: { id: number }[]) => setSel((s) => {
    const n = new Set(s);
    if (rows.every((r) => n.has(r.id))) rows.forEach((r) => n.delete(r.id)); else rows.forEach((r) => n.add(r.id));
    return n;
  });
  const allShownSelected = allIn(shown);
  const picked = enriched.filter((l) => sel.has(l.id));
  const tally: Record<string, number> = {};
  picked.forEach((p) => { const k = p.next ? letterOf(p.next).label : "Nothing due"; tally[k] = (tally[k] ?? 0) + 1; });

  const unitChip = (id: number) => {
    const p = places.get(id);
    if (!p || (p.floor === null && !p.suite)) return null;
    const f = p.floor === null ? "" : p.floor < 0 ? "B" : p.floor === 0 ? "G" : p.floor === 0.5 ? "M" : `F${p.floor}`;
    return <span className="shrink-0 rounded bg-[#EEF1ED] px-1.5 py-px text-[10px] font-bold text-soft" title={`${floorLabel(p.floor)}${p.suite ? `, suite ${p.suite}` : ""}`}>{[f, p.suite].filter(Boolean).join(" · ")}</span>;
  };

  const renderRow = (l: (typeof enriched)[number]) => {
            const on = sel.has(l.id);
            const inner = (
              <>
                <span className="min-w-0 flex-1 lg:flex-none">
                  <span className="flex items-center gap-1.5">
                    {l.unseen ? <span className="h-2 w-2 shrink-0 rounded-full bg-[#0F766E]" title="New activity from your team" /> : null}
                    {l.starred ? <Icon name="star" size={14} strokeWidth={2.4} className="shrink-0 fill-[#F59E0B] text-[#D97706]" /> : null}
                    {l.planB ? <span className="shrink-0 rounded bg-[#EDE9FE] px-1.5 py-px text-[10px] font-bold text-[#5B21B6]">PLAN B</span> : null}
                    <span className="truncate text-[15px] font-semibold lg:text-[14px]">{l.name}</span>
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted">
                    {unitChip(l.id)}
                    <span className="truncate">{l.address || l.area}</span>
                  </span>
                  {l.lastContact ? (() => {
                    const by = l.lastContact.by ? person.get(l.lastContact.by) : null;
                    return (
                      <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] font-semibold text-[#0B6B34]">
                        <Icon name="check" size={11} strokeWidth={3} className="shrink-0" />
                        <span className="truncate">{CONTACT_WORD[l.lastContact.kind] ?? "Contacted"} · {timeAgo(l.lastContact.at)}{by ? <> · <span style={{ color: by.color }}>{by.id === me ? "you" : by.name.split(" ")[0]}</span></> : null}</span>
                      </span>
                    );
                  })() : null}
                </span>
                <span className="hidden min-w-0 truncate text-[13px] text-soft lg:block">{[places.get(l.id)?.building, places.get(l.id)?.vicinity].filter(Boolean).join(" · ") || "—"}{l.insuredPersons != null ? <span className="ml-1.5 text-[11px] text-muted">· {l.insuredPersons} IPs</span> : null}</span>
                <span className="hidden min-w-0 lg:block">
                  <span className="block truncate text-[13px]">{l.contactPerson || <span className="text-muted">—</span>}</span>
                  {l.phones ? <span className="block truncate text-[12px] text-muted">{l.phones}</span> : null}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1 lg:items-start">
                  {rankCol ? <span title={rankLabel} className="rounded-md bg-[#FFF1D6] px-1.5 py-px text-[11px] font-bold text-[#7A4300]">{value.get(l.id) ?? "—"}</span> : null}
                  {l.resolved ? <span className="inline-flex items-center gap-1 rounded-md bg-[#F1F3F0] px-2 py-0.5 text-[11px] font-semibold text-muted"><Icon name="resolve" size={12} />Resolved</span> : <StatusPill status={l.status} />}
                  {l.next ? <span className="text-[11px] text-muted lg:hidden">Next: <b className="font-semibold text-ink">{letterOf(l.next).short}</b></span> : null}
                </span>
                <span className="hidden text-[13px] lg:block">{l.next ? letterOf(l.next).short : <span className="text-muted">—</span>}{l.letterDue ? <span className="ml-1.5 rounded bg-[#FFF1D6] px-1.5 py-px text-[10px] font-bold text-[#7A4300]">DUE</span> : null}</span>
                <span className={`hidden text-[13px] lg:block ${l.nextFollowUp && l.nextFollowUp <= today ? "font-semibold text-[#A3340F]" : "text-soft"}`}>{l.nextFollowUp ? niceDate(l.nextFollowUp) : <span className="text-muted">—</span>}</span>
              </>
            );
            return (
              <div key={l.id} className={`flex w-full items-center gap-1 border-b border-line py-1 pl-2.5 pr-5 lg:grid ${COLS_SEL} lg:gap-4 lg:py-1 lg:pl-5 ${on ? "bg-brand-wash" : "bg-white hover:bg-[#FAFBF9]"}`}>
                <button onClick={() => toggle(l.id)} aria-label={on ? `Deselect ${l.name}` : `Select ${l.name}`} aria-pressed={on} className="flex h-11 w-11 shrink-0 items-center justify-center lg:h-8 lg:w-6">
                  {on ? <span className="flex h-6 w-6 items-center justify-center rounded-[7px] bg-brand text-white"><Icon name="check" size={14} strokeWidth={3} /></span>
                      : <span className={`h-6 w-6 rounded-[7px] border-2 bg-white ${l.next ? "border-[#B8C0B9]" : "border-dashed border-[#CDD3CC]"}`} />}
                </button>
                <Link href={`/leads/${l.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-2 lg:contents">{inner}</Link>
              </div>
            );
          };

  return (
    <div>
      <div className="sticky top-0 z-20 flex flex-col gap-3 bg-paper px-5 pb-3 pt-4 lg:px-0">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <Link href="/leads" className="flex items-center gap-1 text-[13px] font-semibold text-brand"><Icon name="back" size={16} />Lists</Link>
            {campaignId && campaigns.find((c) => c.id === campaignId) ? (
              <CampaignTitle key={campaignId} id={campaignId} name={campaigns.find((c) => c.id === campaignId)!.name} />
            ) : (
              <h1 className="font-display truncate text-2xl font-semibold lg:text-[28px]">{initialQ ? "Search results" : TITLES[initialFilter] ?? "All businesses"}</h1>
            )}
          </div>
          <div className="flex gap-2">
            <button onClick={() => setTSheet(true)} aria-label="High-value targets" className={`btn min-h-10 gap-1.5 px-3 text-[13px] ${targets.on ? "btn-primary" : "btn-ghost"}`}><Icon name="radar" size={18} />Targets</button>
            {campaignId && !localMode ? <a href={`/api/export?campaignId=${campaignId}`} className="btn btn-ghost min-h-10 px-3 text-[13px]" aria-label="Export to Excel"><Icon name="download" size={18} /></a> : null}
          </div>
        </div>
        <label className="flex h-11 items-center gap-2.5 rounded-[14px] border border-edge bg-white px-3.5 lg:max-w-md">
          <Icon name="search" size={18} className="text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, phone, building or ref no." className="flex-1 bg-transparent text-[15px] outline-none" />
          {q ? <button onClick={() => setQ("")} aria-label="Clear search"><Icon name="x" size={16} /></button> : null}
        </label>
        <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 lg:mx-0 lg:flex-wrap lg:px-0">
          {FILTERS.map((f) => {
            const count = f.key === "due" ? enriched.filter((l) => l.letterDue).length : f.key === "unseen" ? unseen.length
              : f.key === "starred" ? enriched.filter((l) => l.starred && !l.resolved).length
              : f.key === "planb" ? enriched.filter((l) => l.planB && !l.resolved).length
              : f.key === "contacted" ? enriched.filter((l) => l.lastContact && !l.resolved).length
              : f.key === "uncontacted" ? enriched.filter((l) => !l.lastContact && !l.resolved).length : f.key === "resolved" ? enriched.filter((l) => l.resolved).length : null;
            return (
              <button key={f.key} onClick={() => setFilter(f.key)} className={`chip shrink-0 whitespace-nowrap ${filter === f.key ? "chip-on" : ""}`}>
                {f.label}{count ? ` · ${count}` : ""}
              </button>
            );
          })}
        </div>
      </div>

      {filter === "contacted" ? (
        <div className="mx-5 mb-2 flex items-center gap-2 lg:mx-0">
          <span className="text-[12px] font-semibold text-muted">Contacted by</span>
          <div role="radiogroup" aria-label="Contacted by" className="flex rounded-lg bg-[#E9ECE8] p-0.5">
            {([[false, "Anyone"], [true, "Me"]] as const).map(([k, l]) => (
              <button key={l} role="radio" aria-checked={mine === k} onClick={() => setMine(k)} className={`min-h-8 rounded-md px-3 text-[12px] font-semibold ${mine === k ? "bg-white text-ink shadow-sm" : "text-soft"}`}>{l}</button>
            ))}
          </div>
        </div>
      ) : null}
      {targets.on ? (
        <div className="mx-5 mb-2 flex items-start gap-2.5 rounded-xl border border-[#E8C77A] bg-[#FFF8E8] px-3 py-2.5 lg:mx-0">
          <Icon name="radar" size={18} className="mt-0.5 shrink-0 text-[#7A4300]" />
          <button onClick={() => setTSheet(true)} className="min-w-0 flex-1 text-left">
            <span className="block text-[13px] font-semibold text-ink">Targets · {shown.length.toLocaleString()} {shown.length === 1 ? "business" : "businesses"}</span>
            <span className="block text-[12px] leading-snug text-soft">{[rankLabel ? `Ranked by ${rankLabel}` : "", ...tRules.map((r) => describe(r, cols))].filter(Boolean).join(" · ") || "No conditions"}</span>
          </button>
          <button onClick={() => setTSheet(true)} className="shrink-0 text-[13px] font-semibold text-brand">Edit</button>
          <button onClick={() => setTargets({ ...targets, on: false })} className="shrink-0 text-[13px] font-semibold text-muted">Off</button>
        </div>
      ) : null}
      {tSheet ? <TargetsSheet cols={cols} value={targets} count={countTargets} total={base.length} onApply={setTargets} onClose={() => setTSheet(false)} /> : null}
      <div className="mx-5 mb-2 flex items-center gap-2 lg:mx-0">
        <span className="text-[12px] font-semibold text-muted">Group by</span>
        <div role="radiogroup" aria-label="Group by" className="flex rounded-lg bg-[#E9ECE8] p-0.5">
          {([["building", "Building"], ["area", "Area"], ["none", "None"]] as const).map(([k, l]) => (
            <button key={k} role="radio" aria-checked={groupBy === k} onClick={() => setGroupBy(k)} className={`min-h-8 rounded-md px-3 text-[12px] font-semibold ${groupBy === k ? "bg-white text-ink shadow-sm" : "text-soft"}`}>{l}</button>
          ))}
        </div>
        {groupBy !== "none" && groupList.length > 1 && !searching ? (
          <button onClick={() => setAll(anyOpen)} className="ml-auto text-[12px] font-semibold text-brand">{anyOpen ? "Close all" : "Open all"}</button>
        ) : null}
      </div>
      <div className="mx-5 mb-2 flex items-center gap-3 rounded-xl border border-line bg-white px-3 py-2 lg:mx-0" style={sel.size ? { borderColor: "#9CC7AE", background: "#F1F8F3" } : undefined}>
        <span className="flex-1 text-[13px] text-soft">{sel.size ? <><b className="text-ink">{sel.size}</b> selected{!allShownSelected ? ` of ${shown.length}` : ""}</> : <>{shown.length} shown</>}</span>
        {shown.length ? <button onClick={() => toggleMany(shown)} className="text-[13px] font-semibold text-brand">{allShownSelected ? "Deselect all" : `Select all ${shown.length}`}</button> : null}
        {sel.size ? <button onClick={() => setSel(new Set())} className="text-[13px] font-semibold text-muted">Clear</button> : null}
      </div>
      <div className="lg:card lg:overflow-hidden">
      <div className={`hidden border-b border-line bg-white px-5 py-2.5 lg:grid ${COLS_SEL} lg:items-center lg:gap-4`}>
        {(
          <button onClick={() => toggleMany(shown)} aria-label={allShownSelected ? "Deselect all shown" : "Select all shown"} className={`flex h-6 w-6 items-center justify-center rounded-[7px] ${allShownSelected ? "bg-brand text-white" : sel.size ? "bg-brand/60 text-white" : "border-2 border-[#B8C0B9]"}`}>
            {allShownSelected ? <Icon name="check" size={14} strokeWidth={3} /> : sel.size ? <span className="h-0.5 w-3 rounded bg-white" /> : null}
          </button>
        )}
        {["Business", "Building / area", "Contact", "Status", "Next letter", "Follow-up"].map((h) => <span key={h} className="label">{h}</span>)}
      </div>
      {visible.map((g) => {
        const all = rowsOf(groupList.find((x) => x.key === g.key)?.ids ?? g.ids);
        return (
          <section key={g.key}>
            {groupBy !== "none" ? (
              <div className="flex items-center justify-between gap-3 border-t border-line bg-[#EDF0EB] px-5 py-2 lg:border-t-0 lg:py-1.5">
                <button onClick={() => flip(g.key)} aria-expanded={!isClosed(g.key)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  <Icon name="chevron" size={16} className={`shrink-0 text-soft transition-transform ${isClosed(g.key) ? "-rotate-90" : ""}`} />
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-bold uppercase tracking-wide text-soft lg:text-[11px]">{g.title} · {all.length}{rankCol ? <span className="ml-1.5 rounded bg-[#FFF1D6] px-1 normal-case tracking-normal text-[#7A4300]">total {Math.round(groupValue(all.map((r) => r.id)) * 10) / 10}</span> : null}</span>
                    {g.sub ? <span className="block truncate text-[11px] text-muted">{g.sub}</span> : null}
                  </span>
                </button>
                <button onClick={() => toggleMany(all)} className="shrink-0 text-[13px] font-semibold text-brand">{allIn(all) ? "Deselect" : "Select all"} {all.length}</button>
              </div>
            ) : null}
            {groupBy !== "none" && isClosed(g.key) ? null : g.subs.length ? g.subs.map((sub) => {
              const subAll = rowsOf(groupList.find((x) => x.key === g.key)?.subs.find((x) => x.key === sub.key)?.rows ?? sub.rows);
              return (
                <div key={sub.key}>
                  <div className="flex items-center justify-between gap-3 border-b border-line bg-[#F7F8F6] py-1.5 pl-9 pr-5 lg:pl-11">
                    <button onClick={() => flip(`${g.key}/${sub.key}`)} aria-expanded={!isClosed(`${g.key}/${sub.key}`)} className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 text-left">
                      <Icon name="chevron" size={14} className={`shrink-0 text-muted transition-transform ${isClosed(`${g.key}/${sub.key}`) ? "-rotate-90" : ""}`} />
                      <span className="truncate text-[12px] font-semibold text-soft">{sub.label} <span className="font-normal text-muted">· {subAll.length}</span></span>
                    </button>
                    <button onClick={() => toggleMany(subAll)} className="shrink-0 text-[12px] font-semibold text-brand">{allIn(subAll) ? "Deselect" : groupBy === "building" ? "Select floor" : "Select"}</button>
                  </div>
                  {isClosed(`${g.key}/${sub.key}`) ? null : rowsOf(sub.rows).map(renderRow)}
                </div>
              );
            }) : rowsOf(g.ids).map(renderRow)}
          </section>
        );
      })}
      </div>
      {shown.length > limit ? <div className="p-4 text-center"><button className="btn btn-ghost" onClick={() => setLimit(limit + 250)}>Show more ({shown.length - limit})</button></div> : null}
      {shown.length === 0 ? <p className="p-8 text-center text-[14px] text-muted">No businesses match.</p> : null}

      {sel.size > 0 ? (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white px-4 pt-3 lg:left-60 lg:pb-3">
          <div className="mx-auto flex max-w-xl flex-col gap-2 lg:max-w-6xl lg:flex-row lg:items-center lg:gap-4 lg:px-6">
            <div className="flex items-center gap-2 lg:flex-1">
              <span className="min-w-0 flex-1 text-[12px] text-muted lg:text-[13px]"><b className="text-ink">{sel.size} selected</b> · {Object.entries(tally).map(([k, v]) => `${v} × ${k}`).join("  ·  ")}</span>
              {localMode ? null : <ReprintSent leads={shown.filter((l) => sel.has(l.id)).map((l) => ({ id: l.id, name: l.name }))} notices={notices} defaults={reprint} />}
            </div>
            <div className="flex gap-2">
              <BulkFlags ids={[...sel]} resolvedView={filter === "resolved"} allStarred={picked.every((p) => p.starred)} onDone={() => setSel(new Set())} />
              {picked.some((p) => p.next) ? (
                <Link href={`/notices/new?ids=${[...sel].join(",")}`} className="btn btn-primary flex-1"><Icon name="doc" />Generate {picked.filter((p) => p.next).length} notice{picked.filter((p) => p.next).length === 1 ? "" : "s"}</Link>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
