"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { PageHeader } from "./ui";
import { Icon } from "./Icon";
import { loadLeaflet } from "./MapPicker";
import { SheetLinks } from "./SheetLinks";
import { TargetsSheet } from "./TargetsSheet";
import { statusOf } from "@/lib/constants";
import { parseUnit, placeKey, placeList } from "@/lib/places";
import { todayPK } from "@/lib/dates";
import { INDUSTRIES, OTHER, industryOf } from "@/lib/industry";
import { STATUSES } from "@/lib/constants";
import { columns, matches, NO_TARGETS, num, reader, ruleSet, type FieldDefLite, type Targets } from "@/lib/targets";
import { placeSomeAction, startLocateAction, stopLocateAction, type PlaceResult } from "@/app/near/actions";

export type NearLead = {
  id: number; name: string; address: string; location: string; area: string; status: string;
  starred: boolean; resolved: boolean; lat: number | null; lng: number | null; geo: string;
  nextFollowUp?: string | null; campaignId?: number | null; category?: string;
  /** how it has been reached (activities, letters) */
  visited?: boolean; called?: boolean; messaged?: boolean; lettered?: boolean; planB?: boolean;
  /** the sheet's own columns, for Targets */
  extra?: Record<string, string>; insuredPersons?: number | null;
};
export type NearData = {
  leads: NearLead[]; left: number;
  lists?: { id: number; name: string; fieldDefs?: FieldDefLite[] }[];
  /** what's still off the map: named buildings the map doesn't know (biggest first), and plain street addresses */
  report?: { buildings: { name: string; n: number; first: number }[]; plain: number };
  /** buildings sent to the office PC helper to find on Google Maps */
  locate?: { job: { id: number; status: string; wanted: string; done: number; total: number; note: string; message: string } | null; helperOnline: boolean; helperNeedsUpdate?: boolean; toFind: number };
};
type Pos = { lat: number; lng: number; acc: number; at: number };
type Item = NearLead & { floor: string; sort: number; hv: string };
type Group = { key: string; building: string; lat: number; lng: number; dist: number; approx: boolean; items: Item[] };
/** How a business has been reached. "none" = not yet in any way; "any" = in some way (status past Not visited too). */
type Reach = "none" | "any" | "visited" | "called" | "messaged" | "lettered";
/** Near me's filters: within a section any option will do; across sections all must hold. */
export type NearFilters = { reach: Reach[]; status: string[]; starred: boolean; planB: boolean; due: boolean; industry: string[]; closed: boolean };
export const NO_FILTERS: NearFilters = { reach: [], status: [], starred: false, planB: false, due: false, industry: [], closed: false };
const REACH: [Reach, string][] = [["none", "Not contacted yet"], ["any", "Contacted (any way)"], ["visited", "Visited"], ["called", "Called"], ["messaged", "WhatsApp'd"], ["lettered", "Letter sent"]];

const RADII = [100, 250, 500, 1000, 2000];
const fmtDist = (m: number) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);
function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const directions = (g: { lat: number; lng: number }) => `https://www.google.com/maps/dir/?api=1&destination=${g.lat},${g.lng}&travelmode=walking`;
const dm = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");
const reached = (l: NearLead) => !!(l.visited || l.called || l.messaged || l.lettered) || l.status !== "not_visited";
const reachOk = (l: NearLead, r: Reach) =>
  r === "none" ? !reached(l) : r === "any" ? reached(l) : r === "visited" ? !!l.visited : r === "called" ? !!l.called : r === "messaged" ? !!l.messaged : !!l.lettered;
/** Whether a business passes the filters (industry worked out once per business, passed in). */
function passes(l: NearLead, f: NearFilters, today: string, industry: string) {
  if (l.resolved && !f.closed) return false;
  if (f.reach.length && !f.reach.some((r) => reachOk(l, r))) return false;
  if (f.status.length && !f.status.includes(l.status)) return false;
  if (f.starred && !l.starred) return false;
  if (f.planB && !l.planB) return false;
  if (f.due && !(l.nextFollowUp && l.nextFollowUp <= today)) return false;
  if (f.industry.length && !f.industry.includes(industry)) return false;
  return true;
}
const filterCount = (f: NearFilters) => f.reach.length + f.status.length + f.industry.length + (f.starred ? 1 : 0) + (f.planB ? 1 : 0) + (f.due ? 1 : 0) + (f.closed ? 1 : 0);

// ------------------------------------------------------------------ remembering where you were
/**
 * The screen is kept on the phone, so opening a business and coming back (or closing the app and opening it
 * again) lands exactly where you were. Choices (view, distance, filter, list) are kept for good; where-you-were
 * details (search, open buildings, the building open on the map, map position and zoom, full screen, a picked
 * spot, how far down the list) for 12 hours, after which you've likely moved on.
 */
type Saved = {
  view: "list" | "map"; radius: number; f: NearFilters; list: number; q: string; full: boolean;
  open: string[]; sel: string | null; map: { lat: number; lng: number; z: number } | null;
  spot: { lat: number; lng: number } | null; y: number; last: number | null; at: number;
  /** the business found with the map's search (its building stays open on the map) */
  focus: number | null;
};
const KEY = "beat:near:v2";
const DEFAULTS: Saved = { view: "list", radius: 500, f: NO_FILTERS, list: 0, q: "", full: false, open: [], sel: null, map: null, spot: null, y: 0, last: null, at: 0, focus: null };
function readSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Saved | null;
    if (!s) return DEFAULTS;
    const fresh = Date.now() - (s.at ?? 0) < 12 * 3600_000;
    // filters are kept for good (an older phone's one quick filter becomes the matching filter)
    const old = (s as unknown as { only?: string }).only;
    const f: NearFilters = s.f ? { ...NO_FILTERS, ...s.f } : { ...NO_FILTERS, reach: old === "not_visited" ? ["none"] : old === "contacted" ? ["any"] : [], starred: old === "starred", due: old === "due" };
    return { ...DEFAULTS, view: s.view ?? "list", radius: s.radius ?? 500, f, list: s.list ?? 0,
      ...(fresh ? { q: s.q ?? "", full: !!s.full, open: s.open ?? [], sel: s.sel ?? null, map: s.map ?? null, spot: s.spot ?? null, y: s.y ?? 0, last: s.last ?? null, at: s.at, focus: s.focus ?? null } : {}) };
  } catch { return DEFAULTS; }
}
function writeSaved(s: Partial<Saved>) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...readSaved(), ...s, at: Date.now() })); } catch { /* private mode: just don't remember */ }
}
// Targets are the same ones set on the Leads page, kept per list on this phone
const tKey = (list: number) => `beat-targets:${list || "all"}`;
function readTargets(list: number): Targets {
  try { const v = JSON.parse(localStorage.getItem(tKey(list)) ?? "null"); return v && Array.isArray(v.rules) ? v : NO_TARGETS; } catch { return NO_TARGETS; }
}

// the last list and position also stay in memory, so coming back draws at once (then refreshes quietly)
const memo: { data: NearData | null; pos: Pos | null } = { data: null, pos: null };

/**
 * Businesses on my beats around where I'm standing, nearest first, grouped by building.
 * Distances are worked out on the phone, so it also works from the saved copy with no signal.
 */
export function NearMe({ initial, local = false }: { initial?: NearData; local?: boolean }) {
  const saved = useRef<Saved>(DEFAULTS);
  const [ready, setReady] = useState(false);
  const [data, setData] = useState<NearData | null>(initial ?? memo.data);
  const [loadErr, setLoadErr] = useState("");
  const [gps, setGps] = useState<Pos | null>(memo.pos);
  const [posErr, setPosErr] = useState("");
  const [spot, setSpot] = useState<{ lat: number; lng: number } | null>(null);
  const [radius, setRadius] = useState(500);
  const [f, setF] = useState<NearFilters>(NO_FILTERS);
  const [drawer, setDrawer] = useState(false);
  const [list, setList] = useState(0);
  const [q, setQ] = useState("");
  const [view, setView] = useState<"list" | "map">("list");
  const [full, setFull] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<string | null>(null);
  const [last, setLast] = useState<number | null>(null);
  const [targets, setTargetsState] = useState<Targets>(NO_TARGETS);
  const [tSheet, setTSheet] = useState(false);
  const [run, setRun] = useState<(PlaceResult & { going: boolean; start: number }) | null>(null);
  const [fixOpen, setFixOpen] = useState(false);
  const [moreB, setMoreB] = useState(false);
  const [focus, setFocus] = useState<number | null>(null);
  const [mq, setMq] = useState("");
  const [fly, setFly] = useState<{ lat: number; lng: number; n: number } | null>(null);

  // 1. put everything back before anything is shown
  useLayoutEffect(() => {
    const s = readSaved();
    saved.current = s;
    setRadius(s.radius); setF(s.f); setList(s.list); setQ(s.q); setView(s.view); setFull(s.full && s.view === "map");
    setOpen(new Set(s.open)); setSel(s.sel); setLast(s.last); setSpot(s.spot); setFocus(s.focus);
    setReady(true);
  }, []);
  useEffect(() => { if (ready) setTargetsState(readTargets(list)); }, [ready, list]);
  const setTargets = (t: Targets) => { setTargetsState(t); try { localStorage.setItem(tKey(list), JSON.stringify(t)); } catch { /* full */ } };
  // 2. keep it saved as it changes
  useEffect(() => { if (ready) writeSaved({ view, radius, f, list, q, full, open: [...open], sel, spot, last, focus }); }, [ready, view, radius, f, list, q, full, open, sel, spot, last, focus]);
  // 3. how far down the list, as you scroll
  useEffect(() => {
    if (!ready || view !== "list") return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const on = () => { if (t) return; t = setTimeout(() => { t = null; writeSaved({ y: window.scrollY }); }, 150); };
    window.addEventListener("scroll", on, { passive: true });
    return () => { window.removeEventListener("scroll", on); if (t) clearTimeout(t); };
  }, [ready, view]);

  const load = useCallback(async () => {
    if (local) return;
    try {
      const r = await fetch("/api/near", { cache: "no-store" });
      if (!r.ok) throw new Error();
      const d = (await r.json()) as NearData;
      memo.data = d; setData(d); setLoadErr("");
    } catch { if (!memo.data) setLoadErr("Couldn't load your businesses. Check the connection and try again."); }
  }, [local]);
  useEffect(() => { if (initial) { memo.data = initial; setData(initial); } else load(); }, [initial, load]);

  // while the office PC is finding buildings, refresh now and then so they appear as it goes
  const loc = data?.locate;
  const finding = !!loc?.job && loc.job.wanted === "run" && ["queued", "running", "paused"].includes(loc.job.status);
  useEffect(() => {
    if (!finding || local) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 15_000);
    return () => clearInterval(t);
  }, [finding, local, load]);
  const [locBusy, setLocBusy] = useState(false);
  const startFind = async () => { setLocBusy(true); await startLocateAction(); await load(); setLocBusy(false); };
  const stopFind = async () => { setLocBusy(true); await stopLocateAction(); await load(); setLocBusy(false); };

  // where I am, following me as I walk
  const watch = useRef<number | null>(null);
  const follow = useCallback(() => {
    if (!("geolocation" in navigator)) { setPosErr("This phone can't share its location."); return; }
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    watch.current = navigator.geolocation.watchPosition(
      (p) => { const g = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, at: Date.now() }; memo.pos = g; setGps(g); setPosErr(""); },
      (e) => setPosErr(e.code === 1 ? "Location is blocked for this app. Allow it in the browser's site settings, then tap Try again." : "Couldn't get your location. Step outside or turn on GPS, then tap Try again."),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
  }, []);
  useEffect(() => { follow(); return () => { if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); }; }, [follow]);
  // a spot picked on the map wins over GPS until "Use my location"
  const pos = useMemo(() => (spot ? { ...spot, acc: 0, at: 0 } : gps), [spot, gps]);

  const lists = useMemo(() => data?.lists ?? [], [data]);
  const listName = list ? lists.find((l) => l.id === list)?.name : "";
  const all = useMemo(() => data?.leads ?? [], [data]);
  const today = todayPK();

  // Targets: any column of the sheet, as on the Leads page
  const defs = useMemo(() => Object.fromEntries(lists.map((l) => [l.id, l.fieldDefs ?? []])) as Record<number, FieldDefLite[]>, [lists]);
  const read = useMemo(() => reader(defs), [defs]);
  const asT = (l: NearLead) => ({ id: l.id, campaignId: l.campaignId ?? null, extra: l.extra ?? {}, insuredPersons: l.insuredPersons ?? null });
  const industryById = useMemo(() => new Map(all.map((l) => [l.id, industryOf(l)])), [all]);
  const inList = useMemo(() => all.filter((l) => (f.closed || !l.resolved) && (!list || l.campaignId === list)), [all, list, f.closed]);
  const cols = useMemo(() => columns(inList.map(asT), defs), [inList, defs]); // eslint-disable-line react-hooks/exhaustive-deps
  const tRules = useMemo(() => (targets.on ? targets.rules.filter(ruleSet) : []), [targets]);
  const rankCol = targets.on && targets.rank && cols.some((c) => c.id === targets.rank) ? targets.rank : null;
  const rankLabel = rankCol ? cols.find((c) => c.id === rankCol)?.label ?? "" : "";

  const live = useMemo(() => inList.filter((l) => passes(l, f, today, industryById.get(l.id) ?? "") && (!tRules.length || matches(asT(l), tRules, read))),
    [inList, f, today, tRules, read, industryById]); // eslint-disable-line react-hooks/exhaustive-deps
  const placed = useMemo(() => live.filter((l) => l.lat !== null && l.lng !== null), [live]);
  const unplaced = live.length - placed.length;

  const where = useMemo(() => placeList(all), [all]); // building names with spellings merged, as the lists group them
  const groups = useMemo(() => {
    const m = new Map<string, Group>();
    for (const l of placed) {
      const b = where.get(l.id)?.building ?? "";
      const key = b ? `b:${placeKey(b)}` : `l:${l.id}`;
      const u = parseUnit(l.address, !!b);
      const item = { ...l, floor: b ? u.floorLabel : "", sort: u.sort, hv: rankCol ? read(asT(l), rankCol) : "" };
      const g = m.get(key);
      if (g) { g.items.push(item); if (l.geo !== "lookup") g.approx = false; }
      else m.set(key, { key, building: b, lat: l.lat!, lng: l.lng!, dist: 0, approx: l.geo === "lookup", items: [item] });
    }
    const out = [...m.values()];
    for (const g of out) {
      // with a ranking column, the most valuable first; else by floor
      g.items.sort((a, b) => (rankCol ? (num(b.hv) ?? -Infinity) - (num(a.hv) ?? -Infinity) : 0) || a.sort - b.sort || a.name.localeCompare(b.name));
      g.dist = pos ? Math.min(...g.items.map((i) => metres(pos, { lat: i.lat!, lng: i.lng! }))) : 0;
    }
    return out.sort((a, b) => a.dist - b.dist);
  }, [placed, where, pos, rankCol, read]); // eslint-disable-line react-hooks/exhaustive-deps

  const needle = q.trim().toLowerCase();
  const inside = useMemo(() => {
    const within = pos ? groups.filter((g) => g.dist <= radius) : [];
    if (!needle) return within;
    return within.map((g) => ({ ...g, items: g.items.filter((i) => i.name.toLowerCase().includes(needle) || g.building.toLowerCase().includes(needle)) })).filter((g) => g.items.length);
  }, [groups, pos, radius, needle]);
  const count = inside.reduce((n, g) => n + g.items.length, 0);
  const counts = RADII.map((r) => groups.filter((g) => g.dist <= r).reduce((n, g) => n + g.items.length, 0));

  // 4. back on the list: scroll to where I was, once it's drawn
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !ready || view !== "list" || !data || !pos) return;
    restored.current = true;
    const y = saved.current.y;
    if (y > 0) requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
  }, [ready, view, data, pos]);

  const opened = (id: number) => { setLast(id); writeSaved({ last: id, y: view === "list" ? window.scrollY : saved.current.y }); };
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const enrich = useCallback((l: NearLead, b: string): Item => {
    const u = parseUnit(l.address, !!b);
    return { ...l, floor: b ? u.floorLabel : "", sort: u.sort, hv: rankCol ? read(asT(l), rankCol) : "" };
  }, [rankCol, read]); // eslint-disable-line react-hooks/exhaustive-deps
  const focusGroup = useMemo((): Group | null => {
    const t = focus ? all.find((l) => l.id === focus) : null;
    if (!t || t.lat === null || t.lng === null) return null;
    const b = where.get(t.id)?.building ?? "";
    const mates = b ? all.filter((l) => !l.resolved && l.lat !== null && (where.get(l.id)?.building ?? "") === b) : [t];
    if (!mates.some((l) => l.id === t.id)) mates.push(t);
    const items = mates.map((l) => enrich(l, b)).sort((x, y) => (x.id === t.id ? -1 : y.id === t.id ? 1 : x.sort - y.sort || x.name.localeCompare(y.name)));
    return { key: `f:${t.id}`, building: b, lat: t.lat, lng: t.lng, dist: pos ? metres(pos, { lat: t.lat, lng: t.lng }) : 0, approx: t.geo === "lookup", items };
  }, [focus, all, where, enrich, pos]);

  // the map's search: any business on my beats (filters and distance don't hide it), nearest first
  const found = useMemo(() => {
    const n = mq.trim().toLowerCase();
    if (n.length < 2) return [];
    const hit = all.filter((l) => l.name.toLowerCase().includes(n) || (where.get(l.id)?.building ?? "").toLowerCase().includes(n) || l.address.toLowerCase().includes(n));
    const d = (l: NearLead) => (l.lat === null || !pos ? Infinity : metres(pos, { lat: l.lat, lng: l.lng! }));
    const starts = (l: NearLead) => (l.name.toLowerCase().startsWith(n) ? 0 : 1);
    return hit.sort((a, b) => starts(a) - starts(b) || (a.resolved ? 1 : 0) - (b.resolved ? 1 : 0) || d(a) - d(b) || a.name.localeCompare(b.name)).slice(0, 8)
      .map((l) => ({ l, building: where.get(l.id)?.building ?? "", dist: d(l) }));
  }, [mq, all, where, pos]);
  const pick = (l: NearLead) => {
    setMq("");
    if (l.lat === null || l.lng === null) return;
    setFocus(l.id); setSel(`f:${l.id}`);
    setFly({ lat: l.lat, lng: l.lng, n: Date.now() });
    (document.activeElement as HTMLElement | null)?.blur();
  };
  const closePanel = (k: string | null) => { setSel(k); if (!k || !k.startsWith("f:")) setFocus(null); };

  // a dot is one building; a crowded spot on the map can be several shown together ("c:key1|key2")
  const selGroup = useMemo(() => {
    if (!sel) return null;
    if (sel.startsWith("f:")) return focusGroup;
    if (!sel.startsWith("c:")) return groups.find((g) => g.key === sel) ?? null;
    const ks = new Set(sel.slice(2).split("|"));
    const gs = groups.filter((g) => ks.has(g.key));
    if (!gs.length) return null;
    return { key: sel, building: gs.length === 1 ? gs[0].building : `${gs.length} places here`, lat: gs[0].lat, lng: gs[0].lng, dist: Math.min(...gs.map((g) => g.dist)), approx: gs.every((g) => g.approx), items: gs.flatMap((g) => g.items) };
  }, [sel, groups, focusGroup]);
  const showOnMap = (g: Group) => {
    const v = { lat: g.lat, lng: g.lng, z: 18 };
    saved.current = { ...saved.current, map: v, sel: g.key };
    writeSaved({ map: v, sel: g.key, y: window.scrollY });
    setSel(g.key); setView("map");
  };

  // place everything that can be placed: the server does a batch per call, the phone keeps asking
  const place = async () => {
    const zero = { sheet: 0, code: 0, finder: 0, building: 0, looked: 0, found: 0, left: data?.left ?? 0 };
    let acc: PlaceResult & { going: boolean; start: number } = { ...zero, going: true, start: unplaced };
    setRun(acc);
    for (let i = 0; i < 400; i++) {
      const r = await placeSomeAction();
      const moved = r.sheet + r.code + r.finder + r.building + r.looked;
      acc = { sheet: acc.sheet + r.sheet, code: acc.code + r.code, finder: acc.finder + r.finder, building: acc.building + r.building,
        looked: acc.looked + r.looked, found: acc.found + r.found, left: r.left, going: !r.error && r.left > 0 && moved > 0, start: acc.start, error: r.error };
      setRun({ ...acc });
      if (i % 4 === 3) await load();
      if (!acc.going) break;
    }
    await load();
    setRun((x) => (x ? { ...x, going: false } : x));
  };
  const placedTotal = run ? run.sheet + run.code + run.finder + run.building : 0;
  const report = data?.report;

  // businesses not on the map yet: one line, opened when wanted
  const fixCard = data && unplaced > 0 ? (
    <div className="card overflow-hidden">
      <button onClick={() => setFixOpen(!fixOpen)} aria-expanded={fixOpen} className="flex w-full items-center gap-2.5 px-3.5 py-3 text-left">
        <Icon name="locate" size={17} className="shrink-0 text-muted" />
        <span className="min-w-0 flex-1 text-[14px] font-semibold">{unplaced.toLocaleString()} not on the map yet{listName ? ` in ${listName}` : ""}</span>
        {finding ? <span className="shrink-0 text-[12px] text-brand">Finding…</span> : null}
        <Icon name="chevron" size={14} className={`shrink-0 text-muted transition-transform ${fixOpen ? "rotate-180" : ""}`} />
      </button>
      {fixOpen ? (
        <div className="flex flex-col gap-2.5 border-t border-line p-3.5">
          {run ? (
            <div className="flex flex-col gap-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-paper"><div className="h-full bg-brand transition-all" style={{ width: `${run.going ? Math.min(95, Math.round((100 * (run.start - unplaced)) / Math.max(1, run.start)) + 5) : 100}%` }} /></div>
              <span className="text-[12px] text-soft">{run.going ? "Placing… " : run.error ? "" : "Done. "}{placedTotal ? `${placedTotal.toLocaleString()} placed.` : run.going ? "" : "Nothing more could be placed."}</span>
              {run.error ? <span className="text-[12px] text-[#9A2A1C]">{run.error}</span> : null}
            </div>
          ) : null}
          {local ? <span className="text-[12px] text-soft">Open the live app to place them.</span> : (
            <>
              {!run?.going && data.left > 0 ? <button onClick={place} className="btn btn-primary min-h-11 gap-1.5"><Icon name="locate" size={16} />Place them automatically</button> : null}
              {loc && (finding || loc.toFind > 0) ? (
                finding && loc.job ? (
                  <div className="flex flex-col gap-1">
                    <div className="h-1.5 overflow-hidden rounded-full bg-paper"><div className="h-full bg-brand transition-all" style={{ width: `${loc.job.total ? Math.round((100 * loc.job.done) / loc.job.total) : 3}%` }} /></div>
                    <span className="text-[12px] text-soft">{loc.job.total ? `Office PC: ${loc.job.done} of ${loc.job.total} buildings searched on Google Maps.` : "Waiting for the office PC…"}</span>
                    {!loc.helperOnline ? <span className="text-[12px] text-[#7A4300]">The office PC helper is off.</span> : loc.helperNeedsUpdate ? <span className="text-[12px] text-[#7A4300]">Update the helper on the office PC (git pull) and restart it.</span> : null}
                    <button onClick={stopFind} disabled={locBusy} className="self-start text-[12px] font-semibold text-muted underline">Stop</button>
                  </div>
                ) : (
                  <button onClick={startFind} disabled={locBusy} className="btn btn-ghost min-h-11 gap-1.5"><Icon name="search" size={16} />Find {loc.toFind.toLocaleString()} buildings on Google Maps (office PC)</button>
                )
              ) : null}
              <SheetLinks lists={lists} current={list} onDone={() => { void place(); }} />
            </>
          )}
          {report?.buildings.length ? (
            <div className="flex flex-col gap-1">
              <span className="text-[12px] text-soft">Pin one business and its building follows:</span>
              <div className="divide-y divide-line rounded-xl border border-line">
                {report.buildings.slice(0, moreB ? 30 : 5).map((b) => (
                  <Link key={b.name} href={`/leads/${b.first}#position`} onClick={() => opened(b.first)} className="flex items-center gap-2 px-3 py-2 active:bg-paper">
                    <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{b.name}</span>
                    <span className="shrink-0 text-[12px] text-muted">{b.n}</span>
                    <Icon name="chevron" size={14} className="shrink-0 -rotate-90 text-muted" />
                  </Link>
                ))}
              </div>
              {report.buildings.length > 5 ? <button onClick={() => setMoreB(!moreB)} className="self-start text-[12px] font-semibold text-brand">{moreB ? "Fewer" : `${report.buildings.length - 5} more`}</button> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  ) : null;

  const mapSearch = (
    <div className="relative">
      <label className="flex items-center gap-2 rounded-2xl border border-edge bg-white px-3 shadow-sm focus-within:border-brand">
        <Icon name="search" size={16} className="shrink-0 text-muted" />
        <input value={mq} onChange={(e) => setMq(e.target.value)} placeholder="Find a business on the map" aria-label="Find a business on the map" className="min-h-11 w-full bg-transparent text-[14px] outline-none" />
        {mq ? <button onClick={() => setMq("")} aria-label="Clear" className="shrink-0 text-muted"><Icon name="x" size={16} /></button> : null}
      </label>
      {mq.trim().length >= 2 ? (
        <div className="absolute inset-x-0 top-full z-[800] mt-1 max-h-[55dvh] overflow-y-auto rounded-2xl border border-line bg-white shadow-lg" role="listbox">
          {!found.length ? <p className="px-3.5 py-3 text-[13px] text-muted">No business called “{mq.trim()}” on your beats.</p> : found.map(({ l, building, dist }) => {
            const st = statusOf(l.status);
            const off = l.lat === null;
            const body = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold">{l.name}</span>
                  <span className="block truncate text-[12px] text-muted">{off ? "Not on the map yet · open to pin it" : `${Number.isFinite(dist) ? `${fmtDist(dist)} · ` : ""}${building || l.address}`}{l.resolved ? " · closed" : ""}</span>
                </span>
                <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: st.bg, color: st.fg }}>{st.label}</span>
              </>
            );
            return off
              ? <Link key={l.id} href={`/leads/${l.id}#position`} onClick={() => opened(l.id)} role="option" aria-selected={false} className="flex items-center gap-2.5 border-b border-line px-3.5 py-2.5 last:border-0 active:bg-paper">{body}</Link>
              : <button key={l.id} onClick={() => pick(l)} role="option" aria-selected={false} className="flex w-full items-center gap-2.5 border-b border-line px-3.5 py-2.5 text-left last:border-0 active:bg-paper">{body}</button>;
          })}
        </div>
      ) : null}
    </div>
  );

  const tOn = tRules.length > 0;
  const nF = filterCount(f);
  const active: { label: string; off: () => void }[] = [
    ...f.reach.map((r) => ({ label: REACH.find((x) => x[0] === r)![1], off: () => setF({ ...f, reach: f.reach.filter((x) => x !== r) }) })),
    ...f.status.map((k) => ({ label: statusOf(k).label, off: () => setF({ ...f, status: f.status.filter((x) => x !== k) }) })),
    ...(f.starred ? [{ label: "★ Starred", off: () => setF({ ...f, starred: false }) }] : []),
    ...(f.planB ? [{ label: "Plan B", off: () => setF({ ...f, planB: false }) }] : []),
    ...(f.due ? [{ label: "Follow-up due", off: () => setF({ ...f, due: false }) }] : []),
    ...f.industry.map((k) => ({ label: k, off: () => setF({ ...f, industry: f.industry.filter((x) => x !== k) }) })),
    ...(f.closed ? [{ label: "Incl. closed", off: () => setF({ ...f, closed: false }) }] : []),
  ];
  const quick: { label: string; on: () => void }[] = [
    { label: "Not contacted yet", on: () => setF({ ...f, reach: ["none"] }) },
    { label: "Visited", on: () => setF({ ...f, reach: ["visited"] }) },
    { label: "Contacted", on: () => setF({ ...f, reach: ["any"] }) },
    { label: "★ Starred", on: () => setF({ ...f, starred: true }) },
    { label: "Plan B", on: () => setF({ ...f, planB: true }) },
    { label: "Follow-up due", on: () => setF({ ...f, due: true }) },
  ];
  const filterRow = (
    <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
      <button onClick={() => setDrawer(true)} className={`chip shrink-0 gap-1 ${nF ? "chip-on" : ""}`} aria-label="Filters"><Icon name="filter" size={15} />Filters{nF ? ` · ${nF}` : ""}</button>
      <button onClick={() => setTSheet(true)} className={`chip shrink-0 gap-1 ${tOn ? "chip-on" : ""}`} aria-label="High-value targets"><Icon name="radar" size={15} />{tOn ? `Targets · ${live.length}` : "Targets"}</button>
      {active.length
        ? active.map((a) => <button key={a.label} onClick={a.off} className="chip shrink-0 gap-1 border-brand/40 bg-brand-tint text-brand" aria-label={`Remove ${a.label}`}>{a.label}<Icon name="x" size={13} /></button>)
        : quick.map((x) => <button key={x.label} onClick={x.on} className="chip shrink-0">{x.label}</button>)}
    </div>
  );

  return (
    <div className="flex flex-col gap-3 pb-10">
      <PageHeader title="Near me" sub={pos && data ? `${count} within ${fmtDist(radius)}${listName ? ` · ${listName}` : ""}${tOn ? " · targets" : ""}` : "Your businesses, nearest first"} back="/" right={
        <div className="flex shrink-0 rounded-full border border-edge bg-white p-0.5" role="tablist" aria-label="View">
          {(["list", "map"] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`min-h-9 rounded-full px-3.5 text-[13px] font-semibold ${view === v ? "bg-brand text-white" : "text-soft"}`}>{v === "list" ? "List" : "Map"}</button>
          ))}
        </div>
      } />
      <div className="mx-4 flex flex-col gap-3 lg:mx-0">
        {/* where I am · which list */}
        <div className="flex items-center gap-2.5 rounded-2xl border border-line bg-white px-3 py-2">
          <Icon name="locate" size={17} className={`shrink-0 ${pos ? (spot ? "text-[#B45309]" : "text-brand") : "text-muted"}`} />
          <span className="min-w-0 flex-1 truncate text-[13px]">
            {spot ? <span className="font-semibold">Around the spot you picked</span>
              : posErr && !gps ? <span className="text-[#9A2A1C]">{posErr}</span>
              : !gps ? <span className="text-muted">Finding where you are…</span>
              : <><span className="font-semibold">You&apos;re here</span><span className={gps.acc > 150 ? "text-[#7A4300]" : "text-muted"}> · ±{fmtDist(gps.acc)}</span></>}
          </span>
          {spot ? <button onClick={() => { setSpot(null); follow(); }} className="shrink-0 text-[13px] font-semibold text-brand">Use my location</button>
            : posErr && !gps ? <button onClick={follow} className="shrink-0 text-[13px] font-semibold text-brand">Try again</button> : null}
          {lists.length > 1 ? (
            <select aria-label="List" value={list} onChange={(e) => { setList(Number(e.target.value)); setSel(null); }}
              className={`max-w-[42%] shrink-0 truncate rounded-xl border bg-white px-2 py-1.5 text-[13px] font-semibold outline-none ${list ? "border-brand text-brand" : "border-edge"}`}>
              <option value={0}>All lists</option>
              {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          ) : null}
        </div>

        {/* how far, what */}
        <div className="grid grid-cols-5 gap-1 rounded-2xl border border-edge bg-white p-1" role="tablist" aria-label="How far">
          {RADII.map((r, i) => (
            <button key={r} role="tab" aria-selected={radius === r} onClick={() => setRadius(r)} className={`flex min-h-11 flex-col items-center justify-center rounded-xl leading-tight ${radius === r ? "bg-brand text-white" : "text-ink"}`}>
              <span className="text-[13px] font-semibold">{fmtDist(r)}</span>
              {pos ? <span className={`text-[11px] ${radius === r ? "text-white/80" : "text-muted"}`}>{counts[i]}</span> : null}
            </button>
          ))}
        </div>
        {filterRow}
        {loadErr ? <p className="rounded-xl bg-[#FDECEC] px-3 py-2 text-[13px] text-[#9A2A1C]">{loadErr} <button onClick={load} className="font-semibold underline">Retry</button></p> : null}

        {view === "map" && !full ? mapSearch : null}
        {view === "map" ? (
          ready ? <NearMap search={mapSearch} fly={fly} focus={focus} groups={inside} pos={pos} gps={gps} radius={radius} sel={selGroup} last={last} saved={saved} today={today} rankLabel={rankLabel}
            full={full} onFull={setFull} count={count} filters={filterRow}
            radiusSelect={<select aria-label="How far" value={radius} onChange={(e) => setRadius(Number(e.target.value))} className="rounded-xl border border-edge bg-white px-2 py-1.5 text-[13px] font-semibold">{RADII.map((r, i) => <option key={r} value={r}>{fmtDist(r)} · {counts[i]}</option>)}</select>}
            onSelect={closePanel} onPick={(p) => setSpot(p)} onOpen={opened} /> : null
        ) : !data ? (
          <p className="py-6 text-center text-[13px] text-muted">Loading your businesses…</p>
        ) : !pos ? null : (
          <>
            <label className="flex items-center gap-2 rounded-2xl border border-edge bg-white px-3 focus-within:border-brand">
              <Icon name="search" size={16} className="shrink-0 text-muted" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a business or building nearby" className="min-h-11 w-full bg-transparent text-[14px] outline-none" />
              {q ? <button onClick={() => setQ("")} aria-label="Clear search" className="shrink-0 text-muted"><Icon name="x" size={16} /></button> : null}
            </label>
            {!inside.length ? (
              <div className="card flex flex-col items-center gap-1 p-5 text-center">
                <span className="text-[14px] font-semibold">{needle ? `No “${q.trim()}” within ${fmtDist(radius)}` : `Nothing within ${fmtDist(radius)}`}</span>
                {!needle && groups.length ? <span className="text-[13px] text-muted">The nearest is {groups[0].building || groups[0].items[0].name}, {fmtDist(groups[0].dist)} away.</span> : null}
                {!needle && groups.length ? <button onClick={() => setRadius(RADII.find((r) => r >= groups[0].dist) ?? 2000)} className="mt-1 text-[13px] font-semibold text-brand">Widen the search</button> : null}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {inside.map((g) => (
                  <GroupCard key={g.key} g={g} today={today} last={last} rankLabel={rankLabel}
                    open={open.has(g.key) || g.items.length <= 3 || !!needle || g.items.some((i) => i.id === last)}
                    onToggle={() => toggle(g.key)} onOpen={opened} onMap={() => showOnMap(g)} />
                ))}
              </div>
            )}
            {fixCard}
          </>
        )}
      </div>
      {drawer ? <FilterDrawer f={f} onChange={setF} onClose={() => setDrawer(false)} today={today} industryOf={(l) => industryById.get(l.id) ?? ""}
        base={inList.filter((l) => !tRules.length || matches(asT(l), tRules, read))} tOn={tOn} onTargets={() => { setDrawer(false); setTSheet(true); }} /> : null}
      {tSheet ? <TargetsSheet cols={cols} value={targets} count={(t) => inList.filter((l) => matches(asT(l), t.rules.filter(ruleSet), read)).length} total={inList.length} onApply={setTargets} onClose={() => setTSheet(false)} /> : null}
    </div>
  );
}

function FollowUp({ d, today }: { d?: string | null; today: string }) {
  if (!d) return null;
  const late = d < today, now = d === today;
  if (!late && !now) return <span className="text-[11px] text-muted">Follow up {dm(d)}</span>;
  return <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${late ? "bg-[#FDECEC] text-[#9A2A1C]" : "bg-[#FFF3DC] text-[#7A4300]"}`}>{late ? `Overdue ${dm(d)}` : "Due today"}</span>;
}

function Row({ l, today, last, onOpen, building, rankLabel, focus = false }: { l: Item; today: string; last: number | null; onOpen: (id: number) => void; building: boolean; rankLabel: string; focus?: boolean }) {
  const st = statusOf(l.status);
  return (
    <Link href={`/leads/${l.id}`} onClick={() => onOpen(l.id)} data-lead={l.id}
      className={`flex items-center gap-2.5 px-3.5 py-2.5 active:bg-paper ${focus ? "bg-[#FFF1E6] shadow-[inset_3px_0_0_#C2410C]" : l.id === last ? "bg-brand-tint/60" : ""}`}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold">{l.starred ? "★ " : ""}{l.name}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {rankLabel && l.hv ? <span className="rounded-full bg-[#EEF2FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#3730A3]">{rankLabel}: {l.hv}</span> : null}
          {building && l.floor && l.floor !== "Floor not known" ? <span className="text-[12px] text-muted">{l.floor}</span> : null}
          <FollowUp d={l.nextFollowUp} today={today} />
          {focus ? <span className="text-[11px] font-semibold text-[#C2410C]">Found</span> : l.id === last ? <span className="text-[11px] font-semibold text-brand">Last opened</span> : null}
        </span>
      </span>
      <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: st.bg, color: st.fg }}>{st.label}</span>
      <Icon name="chevron" size={14} className="shrink-0 -rotate-90 text-muted" />
    </Link>
  );
}

function summary(items: NearLead[]) {
  const nv = items.filter((i) => i.status === "not_visited").length;
  return nv === items.length ? "none visited" : nv ? `${nv} not visited` : "all contacted";
}

function GroupCard({ g, today, last, open, rankLabel, onToggle, onOpen, onMap }: { g: Group; today: string; last: number | null; open: boolean; rankLabel: string; onToggle: () => void; onOpen: (id: number) => void; onMap: () => void }) {
  const one = !g.building;
  const head = one ? g.items[0].name : g.building;
  const due = g.items.filter((i) => i.nextFollowUp && i.nextFollowUp <= today).length;
  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-1.5 py-2 pl-3 pr-1.5">
        <span className="w-12 shrink-0 text-center"><span className="block text-[14px] font-bold leading-tight">{fmtDist(g.dist)}</span>{g.approx ? <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted">approx.</span> : null}</span>
        {one ? (
          <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{g.items[0].address || "On its own"}</span>
        ) : (
          <button onClick={onToggle} className="min-w-0 flex-1 text-left" aria-expanded={open}>
            <span className="block truncate text-[15px] font-semibold">{head}</span>
            <span className="text-[12px] text-muted">{g.items.length} business{g.items.length === 1 ? "" : "es"} · {summary(g.items)}{due ? <span className="font-semibold text-[#9A2A1C]"> · {due} due</span> : null}</span>
          </button>
        )}
        <button onClick={onMap} aria-label={`Show ${head} on the map`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-soft hover:bg-paper"><Icon name="pin" size={17} /></button>
        <a href={directions(g)} target="_blank" rel="noreferrer" aria-label={`Directions to ${head}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-edge text-brand"><Icon name="locate" size={16} /></a>
      </div>
      {one ? (
        <div className="border-t border-line"><Row l={g.items[0]} today={today} last={last} onOpen={onOpen} building={false} rankLabel={rankLabel} /></div>
      ) : open ? (
        <div className="divide-y divide-line border-t border-line">
          {g.items.map((l) => <Row key={l.id} l={l} today={today} last={last} onOpen={onOpen} building rankLabel={rankLabel} />)}
        </div>
      ) : (
        <button onClick={onToggle} className="w-full border-t border-line py-2 text-[13px] font-semibold text-brand">Show all {g.items.length}</button>
      )}
    </div>
  );
}

/**
 * The map: only what the filters and the distance let through. Places close together on screen are merged into
 * one bubble with their total (tap to zoom in; at full zoom it opens them all). A dot opens its businesses in a
 * panel. Can go full screen. Position, zoom, full screen and the open panel are remembered.
 */
function NearMap({ search, fly, focus, groups, pos, gps, radius, sel, last, saved, today, rankLabel, full, onFull, count, filters, radiusSelect, onSelect, onPick, onOpen }: {
  search: React.ReactNode; fly: { lat: number; lng: number; n: number } | null; focus: number | null;
  groups: Group[]; pos: Pos | null; gps: Pos | null; radius: number; sel: Group | null; last: number | null; today: string; rankLabel: string;
  full: boolean; onFull: (v: boolean) => void; count: number; filters: React.ReactNode; radiusSelect: React.ReactNode;
  saved: React.MutableRefObject<Saved>; onSelect: (k: string | null) => void; onPick: (p: { lat: number; lng: number }) => void; onOpen: (id: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null); // eslint-disable-line @typescript-eslint/no-explicit-any
  const layer = useRef<any>(null); // eslint-disable-line @typescript-eslint/no-explicit-any
  const [failed, setFailed] = useState(false);
  const [up, setUp] = useState(false);
  const cb = useRef({ onSelect, onPick, sel });
  cb.current = { onSelect, onPick, sel };
  const drawRef = useRef<() => void>(() => {});
  const centred = useRef(false);

  useEffect(() => {
    let dead = false;
    loadLeaflet().then((Lf) => {
      if (dead || !box.current || map.current) return;
      const s = saved.current.map;
      const start = s ? { c: [s.lat, s.lng], z: s.z } : pos ? { c: [pos.lat, pos.lng], z: 16 } : { c: [31.515, 74.345], z: 13 };
      centred.current = !!s || !!pos;
      const m = Lf.map(box.current, { zoomControl: false }).setView(start.c, start.z);
      Lf.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(m);
      m.on("click", (e: { latlng: { lat: number; lng: number } }) => { if (cb.current.sel) cb.current.onSelect(null); else cb.current.onPick({ lat: e.latlng.lat, lng: e.latlng.lng }); });
      m.on("moveend", () => { const c = m.getCenter(); const v = { lat: c.lat, lng: c.lng, z: m.getZoom() }; saved.current = { ...saved.current, map: v }; writeSaved({ map: v }); });
      m.on("zoomend", () => drawRef.current());
      map.current = m;
      layer.current = Lf.layerGroup().addTo(m);
      setTimeout(() => m.invalidateSize(), 50);
      setUp(true);
    }).catch(() => setFailed(true));
    return () => { dead = true; map.current?.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // full screen: the page behind stays still; the map takes its new size
  useEffect(() => {
    if (!up) return;
    document.body.style.overflow = full ? "hidden" : "";
    setTimeout(() => map.current?.invalidateSize(), 60);
    return () => { document.body.style.overflow = ""; };
  }, [full, up]);

  drawRef.current = () => {
    const Lf = window.L, m = map.current, g = layer.current;
    if (!up || !Lf || !m || !g) return;
    g.clearLayers();
    // merge places that would overlap on screen at this zoom
    const R = 46;
    const pts = groups.map((x) => ({ x, p: m.latLngToContainerPoint([x.lat, x.lng]) })).sort((a, b) => b.x.items.length - a.x.items.length);
    const clusters: { p: { x: number; y: number }; members: Group[] }[] = [];
    for (const it of pts) {
      const c = clusters.find((k) => Math.hypot(k.p.x - it.p.x, k.p.y - it.p.y) < R);
      if (c) c.members.push(it.x); else clusters.push({ p: it.p, members: [it.x] });
    }
    for (const c of clusters) {
      const items = c.members.flatMap((x) => x.items);
      const n = items.length;
      const nv = items.some((i) => i.status === "not_visited");
      const due = items.some((i) => i.nextFollowUp && i.nextFollowUp <= today);
      const isSel = !!sel && (sel.key === c.members[0].key || (sel.key.startsWith("c:") && c.members.some((x) => sel.key.includes(x.key))));
      const isLast = items.some((i) => i.id === last);
      const many = c.members.length > 1;
      const size = (isSel ? 8 : 0) + (n >= 100 ? 44 : n >= 20 ? 38 : n >= 5 ? 32 : 28);
      const bg = due ? "#B45309" : nv ? "#0E5A3C" : "#6B7A70";
      const html = `<div style="width:${size}px;height:${size}px;border-radius:999px;background:${bg};color:#fff;font:700 ${n >= 100 ? 12 : 13}px system-ui;display:flex;align-items:center;justify-content:center;border:${isSel ? 3 : 2}px solid ${isLast && !isSel ? "#2563EB" : "#fff"};box-shadow:0 1px 4px rgba(0,0,0,.35)${many ? `,0 0 0 4px ${bg}33` : ""}">${n}</div>`;
      const at = many
        ? m.containerPointToLatLng([c.members.reduce((s, x) => s + m.latLngToContainerPoint([x.lat, x.lng]).x, 0) / c.members.length, c.members.reduce((s, x) => s + m.latLngToContainerPoint([x.lat, x.lng]).y, 0) / c.members.length])
        : [c.members[0].lat, c.members[0].lng];
      Lf.marker(at, { icon: Lf.divIcon({ className: "", iconSize: [size, size], iconAnchor: [size / 2, size / 2], html }), zIndexOffset: isSel ? 1000 : n }).addTo(g)
        .on("click", (e: { originalEvent?: Event }) => {
          e.originalEvent?.stopPropagation?.();
          if (!many) { cb.current.onSelect(c.members[0].key); return; }
          const b = Lf.latLngBounds(c.members.map((x) => [x.lat, x.lng]));
          const spread = m.latLngToContainerPoint(b.getNorthEast()).distanceTo(m.latLngToContainerPoint(b.getSouthWest()));
          // still overlapping at full zoom (one spot): show them together
          if (m.getZoom() >= 18 || spread < 4) cb.current.onSelect("c:" + c.members.map((x) => x.key).join("|"));
          else m.fitBounds(b.pad(0.4), { maxZoom: 18 });
        });
    }
    // the business found with the search: a pin of its own, whatever the filters
    const f = focus && sel?.key === `f:${focus}` ? sel.items.find((i) => i.id === focus) : null;
    if (f && f.lat !== null && f.lng !== null) {
      Lf.marker([f.lat, f.lng], { zIndexOffset: 2000, interactive: false, icon: Lf.divIcon({ className: "", iconSize: [30, 42], iconAnchor: [15, 40],
        html: `<svg width="30" height="42" viewBox="0 0 30 42"><path d="M15 41C15 41 28 25.5 28 15A13 13 0 0 0 2 15c0 10.5 13 26 13 26z" fill="#C2410C" stroke="#fff" stroke-width="2.5"/><circle cx="15" cy="15" r="5" fill="#fff"/></svg>` }) }).addTo(g);
    }
    if (pos) {
      Lf.circle([pos.lat, pos.lng], { radius, color: "#0E5A3C", weight: 1.5, fillOpacity: 0.03, dashArray: "5 5", interactive: false }).addTo(g);
      if (!pos.at) Lf.circleMarker([pos.lat, pos.lng], { radius: 7, color: "#fff", weight: 2.5, fillColor: "#B45309", fillOpacity: 1, interactive: false }).addTo(g);
    }
    if (gps) {
      if (gps.acc > 15) Lf.circle([gps.lat, gps.lng], { radius: gps.acc, color: "#2563EB", weight: 0, fillOpacity: 0.12, interactive: false }).addTo(g);
      Lf.circleMarker([gps.lat, gps.lng], { radius: 7, color: "#fff", weight: 2.5, fillColor: "#2563EB", fillOpacity: 1, interactive: false }).addTo(g);
      if (!centred.current) { m.setView([gps.lat, gps.lng], 16); centred.current = true; }
    }
  };
  useEffect(() => { drawRef.current(); }, [up, groups, pos, gps, radius, sel, last, today, focus]);
  // a business picked in the search: fly there (with room for the panel below)
  useEffect(() => {
    if (!up || !fly || !map.current) return;
    const m = map.current;
    const z = Math.max(18, m.getZoom());
    const p = m.project([fly.lat, fly.lng], z).add([0, m.getSize().y * 0.22]);
    m.flyTo(m.unproject(p, z), z, { duration: 0.8 });
  }, [up, fly]);

  if (failed) return <div className="card p-5 text-center text-[13px] text-muted">The map couldn&apos;t load here. The list still works.</div>;
  const btn = "flex h-10 w-10 items-center justify-center rounded-xl bg-white shadow";
  return (
    <div className={full ? "fixed inset-0 z-[1200] bg-white" : "relative h-[calc(100dvh-330px)] min-h-[360px] w-full overflow-hidden rounded-2xl border border-line"}>
      <div ref={box} className="absolute inset-0" style={{ zIndex: 0 }} />
      {full ? (
        <div className="absolute inset-x-0 top-0 z-[650] flex flex-col gap-2 bg-gradient-to-b from-white via-white/95 to-white/0 px-3 pb-4 pt-[max(10px,env(safe-area-inset-top))]">
          <div className="flex items-center gap-2">
            <button onClick={() => onFull(false)} aria-label="Exit full screen" className={`${btn} shrink-0`}><Icon name="collapse" size={18} /></button>
            <div className="min-w-0 flex-1">{search}</div>
          </div>
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-[13px] font-semibold">{count} within</span>
            {radiusSelect}
          </div>
          {filters}
        </div>
      ) : null}
      <div className={`absolute right-2.5 z-[500] flex flex-col gap-2 ${full ? "top-[178px]" : "top-2.5"}`}>
        {!full ? <button aria-label="Full screen" onClick={() => onFull(true)} className={btn}><Icon name="expand" size={17} /></button> : null}
        <button aria-label="Zoom in" onClick={() => map.current?.zoomIn()} className={`${btn} text-[20px] font-semibold`}>+</button>
        <button aria-label="Zoom out" onClick={() => map.current?.zoomOut()} className={`${btn} text-[20px] font-semibold`}>−</button>
        <button aria-label="Go to my location" onClick={() => { if (gps) map.current?.setView([gps.lat, gps.lng], Math.max(16, map.current.getZoom())); }} className={`${btn} text-[#2563EB]`}><Icon name="locate" size={18} /></button>
      </div>
      {sel ? (
        <div className="absolute inset-x-0 bottom-0 z-[600] flex max-h-[60%] flex-col rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(0,0,0,.18)]" role="dialog" aria-label={sel.building || sel.items[0].name}>
          <div className="flex items-center gap-1.5 border-b border-line py-2 pl-3.5 pr-1.5">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold">{sel.building || sel.items[0].name}</span>
              <span className="text-[12px] text-muted">{pos ? `${fmtDist(sel.dist)} · ` : ""}{sel.items.length} business{sel.items.length === 1 ? "" : "es"} · {summary(sel.items)}{sel.approx ? " · approx." : ""}</span>
            </span>
            <a href={directions(sel)} target="_blank" rel="noreferrer" aria-label="Directions" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-edge text-brand"><Icon name="locate" size={16} /></a>
            <button onClick={() => onSelect(null)} aria-label="Close" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-paper"><Icon name="x" size={18} /></button>
          </div>
          <div className="divide-y divide-line overflow-y-auto overscroll-contain">
            {sel.items.map((l) => <Row key={l.id} l={l} today={today} last={last} onOpen={onOpen} building={!!sel.building} rankLabel={rankLabel} focus={l.id === focus} />)}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * All of Near me's filters in one place, with how many businesses each would leave (given the others).
 * Changes apply as you tap; "Show N" closes it.
 */
function FilterDrawer({ f, onChange, onClose, base, today, industryOf: ind, tOn, onTargets }: {
  f: NearFilters; onChange: (f: NearFilters) => void; onClose: () => void; base: NearLead[]; today: string;
  industryOf: (l: NearLead) => string; tOn: boolean; onTargets: () => void;
}) {
  const n = (g: NearFilters) => base.filter((l) => passes(l, g, today, ind(l))).length;
  const total = n(f);
  const flip = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);
  // industries present in these businesses, most common first
  const inds = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of base) if (passes(l, { ...f, industry: [] }, today, ind(l))) m.set(ind(l), (m.get(ind(l)) ?? 0) + 1);
    return [...INDUSTRIES, OTHER].filter((k) => m.get(k) || f.industry.includes(k)).sort((a, b) => (a === OTHER ? 1 : b === OTHER ? -1 : (m.get(b) ?? 0) - (m.get(a) ?? 0))).map((k) => [k, m.get(k) ?? 0] as const);
  }, [base, f, today, ind]);
  const chip = (on: boolean, label: React.ReactNode, count: number | null, tap: () => void, key: string) => (
    <button key={key} onClick={tap} aria-pressed={on} className={`chip gap-1 ${on ? "chip-on" : ""} ${!on && count === 0 ? "opacity-45" : ""}`}>
      {label}{count !== null ? <span className={on ? "opacity-80" : "text-muted"}>{count}</span> : null}
    </button>
  );
  const Section = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
    <section className="flex flex-col gap-2 border-b border-line pb-3.5">
      <span className="flex items-baseline gap-2"><span className="text-[14px] font-semibold">{title}</span>{hint ? <span className="text-[11px] text-muted">{hint}</span> : null}</span>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </section>
  );
  return (
    <div className="fixed inset-0 z-[1250] flex flex-col justify-end bg-black/35" onClick={onClose}>
      <div className="flex max-h-[88dvh] flex-col rounded-t-3xl bg-white" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Filters">
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <span className="flex-1 text-[17px] font-semibold">Filters</span>
          {filterCount(f) ? <button onClick={() => onChange(NO_FILTERS)} className="text-[13px] font-semibold text-muted underline">Clear all</button> : null}
          <button onClick={onClose} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-full text-muted"><Icon name="x" size={18} /></button>
        </div>
        <div className="flex flex-col gap-3.5 overflow-y-auto overscroll-contain px-4 py-3.5">
          <Section title="How you've reached them" hint="any of these">
            {REACH.map(([k, l]) => chip(f.reach.includes(k), l, n({ ...f, reach: [k] }), () => onChange({ ...f, reach: k === "none" ? (f.reach.includes("none") ? [] : ["none"]) : flip(f.reach.filter((x) => x !== "none"), k) }), k))}
          </Section>
          <Section title="Marked">
            {chip(f.starred, "★ Starred", n({ ...f, starred: true }), () => onChange({ ...f, starred: !f.starred }), "starred")}
            {chip(f.planB, "Plan B", n({ ...f, planB: true }), () => onChange({ ...f, planB: !f.planB }), "planb")}
            {chip(f.due, "Follow-up due", n({ ...f, due: true }), () => onChange({ ...f, due: !f.due }), "due")}
            <button onClick={onTargets} className={`chip gap-1 ${tOn ? "chip-on" : ""}`}><Icon name="radar" size={14} />{tOn ? "Targets on · edit" : "High-value targets…"}</button>
          </Section>
          <Section title="Status" hint="any of these">
            {STATUSES.map((st) => ({ st, c: n({ ...f, status: [st.key] }) })).filter(({ st, c }) => c > 0 || f.status.includes(st.key))
              .map(({ st, c }) => chip(f.status.includes(st.key), st.label, c, () => onChange({ ...f, status: flip(f.status, st.key) }), st.key))}
          </Section>
          <Section title="Industry" hint="from Google's category, the sheet, or the name">
            {inds.map(([k, c]) => chip(f.industry.includes(k), k, c, () => onChange({ ...f, industry: flip(f.industry, k) }), k))}
          </Section>
          <label className="flex items-center gap-2.5 pb-1">
            <input type="checkbox" className="h-5 w-5 accent-[#0E5A3C]" checked={f.closed} onChange={(e) => onChange({ ...f, closed: e.target.checked })} />
            <span className="text-[14px]">Include closed businesses <span className="text-muted">(registered, resolved)</span></span>
          </label>
        </div>
        <div className="border-t border-line px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
          <button onClick={onClose} className="btn btn-primary min-h-12 w-full text-[15px]">Show {total.toLocaleString()} business{total === 1 ? "" : "es"}</button>
        </div>
      </div>
    </div>
  );
}
