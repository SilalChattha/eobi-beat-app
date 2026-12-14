"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { PageHeader } from "./ui";
import { Icon } from "./Icon";
import { loadLeaflet } from "./MapPicker";
import { statusOf } from "@/lib/constants";
import { parseUnit, placeKey, placeList } from "@/lib/places";
import { placeSomeAction, type PlaceResult } from "@/app/near/actions";

export type NearLead = {
  id: number; name: string; address: string; location: string; area: string; status: string;
  starred: boolean; resolved: boolean; lat: number | null; lng: number | null; geo: string;
};
export type NearData = { leads: NearLead[]; left: number; lookups?: "address" | "building" };
type Pos = { lat: number; lng: number; acc: number; at: number; picked?: boolean };
type Group = { key: string; building: string; lat: number; lng: number; dist: number; approx: boolean; items: (NearLead & { floor: string; sort: number })[] };

const RADII = [100, 250, 500, 1000, 2000];
const fmtDist = (m: number) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);
function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const directions = (g: { lat: number; lng: number }) => `https://www.google.com/maps/dir/?api=1&destination=${g.lat},${g.lng}&travelmode=walking`;

/**
 * Businesses on my beats around where I'm standing, nearest first, grouped by building.
 * Distances are worked out on the phone, so it also works from the saved copy with no signal.
 */
export function NearMe({ initial, local = false }: { initial?: NearData; local?: boolean }) {
  const [data, setData] = useState<NearData | null>(initial ?? null);
  const [loadErr, setLoadErr] = useState("");
  const [pos, setPos] = useState<Pos | null>(null);
  const [posErr, setPosErr] = useState("");
  const [radius, setRadius] = useState(500);
  const [only, setOnly] = useState<"all" | "not_visited" | "starred">("all");
  const [view, setView] = useState<"list" | "map">("list");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [run, setRun] = useState<(PlaceResult & { going: boolean; start: number }) | null>(null);
  const picked = useRef(false);

  const load = useCallback(async () => {
    if (local) return;
    try {
      const r = await fetch("/api/near", { cache: "no-store" });
      if (!r.ok) throw new Error();
      setData(await r.json()); setLoadErr("");
    } catch { setLoadErr("Couldn't load your businesses. Check the connection and try again."); }
  }, [local]);
  useEffect(() => { if (!initial) load(); }, [initial, load]);
  useEffect(() => { if (initial) setData(initial); }, [initial]);

  // where I am: follows me as I walk, unless I picked a spot on the map
  const watch = useRef<number | null>(null);
  const follow = useCallback(() => {
    picked.current = false;
    if (!("geolocation" in navigator)) { setPosErr("This phone can't share its location."); return; }
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    watch.current = navigator.geolocation.watchPosition(
      (p) => { if (!picked.current) { setPos({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, at: Date.now() }); setPosErr(""); } },
      (e) => setPosErr(e.code === 1 ? "Location is blocked for this app. Allow it in the browser's site settings (the icon left of the address), then tap Try again." : "Couldn't get your location. Step outside or turn on GPS, then tap Try again."),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
  }, []);
  useEffect(() => { follow(); return () => { if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); }; }, [follow]);

  const all = data?.leads ?? [];
  const live = useMemo(() => all.filter((l) => !l.resolved && (only === "all" || (only === "starred" ? l.starred : l.status === "not_visited"))), [all, only]);
  const placed = live.filter((l) => l.lat !== null && l.lng !== null);
  const unplaced = live.length - placed.length;

  const groups = useMemo(() => {
    const m = new Map<string, Group>();
    // building names with spellings merged, the same way the lists group them
    const where = placeList(all);
    for (const l of placed) {
      const b = where.get(l.id)?.building ?? "";
      const key = b ? `b:${placeKey(b)}` : `l:${l.id}`;
      const u = parseUnit(l.address, !!b);
      const item = { ...l, floor: b ? u.floorLabel : "", sort: u.sort };
      const g = m.get(key);
      if (g) { g.items.push(item); if (l.geo !== "lookup") g.approx = false; }
      else m.set(key, { key, building: b, lat: l.lat!, lng: l.lng!, dist: 0, approx: l.geo === "lookup", items: [item] });
    }
    const out = [...m.values()];
    for (const g of out) {
      g.items.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
      g.dist = pos ? Math.min(...g.items.map((i) => metres(pos, { lat: i.lat!, lng: i.lng! }))) : 0;
    }
    return out.sort((a, b) => a.dist - b.dist);
  }, [placed, all, pos]);
  const inside = pos ? groups.filter((g) => g.dist <= radius) : [];
  const count = inside.reduce((n, g) => n + g.items.length, 0);
  const counts = RADII.map((r) => groups.filter((g) => g.dist <= r).reduce((n, g) => n + g.items.length, 0));

  // place everything that can be placed: the server does a batch per call, the phone keeps asking
  const place = async () => {
    const zero = { sheet: 0, code: 0, finder: 0, address: 0, building: 0, looked: 0, found: 0, left: data?.left ?? 0 };
    let acc: PlaceResult & { going: boolean; start: number } = { ...zero, going: true, start: unplaced };
    setRun(acc);
    for (let i = 0; i < 400; i++) {
      const r = await placeSomeAction();
      const moved = r.sheet + r.code + r.finder + r.address + r.building + r.looked;
      acc = { sheet: acc.sheet + r.sheet, code: acc.code + r.code, finder: acc.finder + r.finder, address: acc.address + r.address, building: acc.building + r.building,
        looked: acc.looked + r.looked, found: acc.found + r.found, left: r.left, going: !r.error && r.left > 0 && moved > 0, start: acc.start, error: r.error };
      setRun({ ...acc });
      if (i % 4 === 3) await load();
      if (!acc.going) break;
    }
    await load();
    setRun((x) => (x ? { ...x, going: false } : x));
  };
  const placedTotal = run ? run.sheet + run.code + run.finder + run.address + run.building : 0;
  const top = !!data && unplaced > 0 && placed.length < live.length / 2;
  const placeCard = data && unplaced ? (
    <div className={`card flex flex-col gap-2.5 p-3.5 ${top ? "ring-1 ring-brand/30" : ""}`}>
      <span className="text-[15px] font-semibold">{unplaced.toLocaleString()} of {live.length.toLocaleString()} aren&apos;t on the map yet</span>
      {run ? (
        <div className="flex flex-col gap-1.5">
          <div className="h-1.5 overflow-hidden rounded-full bg-paper"><div className="h-full bg-brand transition-all" style={{ width: `${run.going ? Math.min(95, Math.round((100 * (run.start - unplaced)) / Math.max(1, run.start)) + 5) : 100}%` }} /></div>
          <span className="text-[12px] text-soft">
            {run.going ? "Placing… " : run.error ? "" : "Done. "}
            {placedTotal ? `${placedTotal.toLocaleString()} placed` : run.going ? "" : "Nothing more could be placed"}
            {placedTotal ? `: ${[[run.code, "from map codes"], [run.sheet, "from the sheet's links"], [run.finder, "from Lead Finder"], [run.address, "by address"], [run.building, "sharing their building"]].filter(([n]) => n).map(([n, l]) => `${(n as number).toLocaleString()} ${l}`).join(", ")}` : ""}
            {run.going && run.left ? `. ${run.left.toLocaleString()} still to look up` : ""}
          </span>
          {run.error ? <span className="text-[12px] text-[#9A2A1C]">{run.error}</span> : null}
        </div>
      ) : null}
      {local ? (
        <span className="text-[12px] text-soft">This is the saved copy. Tap <b>Open live</b> at the top to place them automatically.</span>
      ) : !run?.going && data.left > 0 ? (
        <>
          <span className="text-[12px] text-soft">
            The app places them from what&apos;s already there: Google map codes in the address (like &ldquo;G8FX+469&rdquo;), Google Maps links or coordinates in the sheet, Lead Finder
            {data.lookups === "building" ? ", and building names looked up on OpenStreetMap (approximate)." : ", and each full address looked up on Google."}
          </span>
          <button onClick={place} className="btn btn-primary min-h-12 gap-1.5"><Icon name="locate" size={16} />Place them automatically</button>
        </>
      ) : null}
      <span className="text-[12px] text-muted">Any that are left get placed exactly when you log an in-person visit (the app saves where you&apos;re standing), or from the business page. One business placed places its whole building.</span>
    </div>
  ) : null;

  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <div className="flex flex-col gap-3 pb-10">
      <PageHeader title="Near me" sub="Your businesses, nearest first" back="/" right={
        <div className="flex shrink-0 rounded-full border border-edge bg-white p-0.5" role="tablist" aria-label="View">
          {(["list", "map"] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`min-h-9 rounded-full px-3.5 text-[13px] font-semibold ${view === v ? "bg-brand text-white" : "text-soft"}`}>{v === "list" ? "List" : "Map"}</button>
          ))}
        </div>
      } />
      <div className="mx-4 flex flex-col gap-3 lg:mx-0">
        {/* where I am */}
        <div className="card flex items-center gap-3 p-3.5">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${pos ? "bg-brand-tint text-brand" : "bg-paper text-muted"}`}><Icon name="locate" size={18} /></span>
          <span className="min-w-0 flex-1 text-[13px]">
            {posErr && !pos ? <span className="text-[#9A2A1C]">{posErr}</span>
              : !pos ? <span className="text-muted">Finding where you are…</span>
              : pos.picked ? <><span className="block font-semibold">Around the spot you picked</span><span className="text-muted">Tap the map again to move it</span></>
              : <><span className="block font-semibold">You&apos;re here{pos.acc > 150 ? " (roughly)" : ""}</span><span className={pos.acc > 150 ? "text-[#7A4300]" : "text-muted"}>Accurate to about {fmtDist(pos.acc)}{pos.acc > 150 ? ", so distances may be off. Step outside for a better fix." : ""}</span></>}
          </span>
          {posErr || pos?.picked ? <button onClick={follow} className="shrink-0 text-[13px] font-semibold text-brand">{pos?.picked ? "Use my location" : "Try again"}</button> : null}
        </div>

        {top ? placeCard : null}

        {/* how far, what */}
        <div className="grid grid-cols-5 gap-1 rounded-2xl border border-edge bg-white p-1" role="tablist" aria-label="How far">
          {RADII.map((r, i) => (
            <button key={r} role="tab" aria-selected={radius === r} onClick={() => setRadius(r)} className={`flex min-h-11 flex-col items-center justify-center rounded-xl leading-tight ${radius === r ? "bg-brand text-white" : "text-ink"}`}>
              <span className="text-[13px] font-semibold">{fmtDist(r)}</span>
              {pos ? <span className={`text-[11px] ${radius === r ? "text-white/80" : "text-muted"}`}>{counts[i]}</span> : null}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {([["all", "All open"], ["not_visited", "Not visited"], ["starred", "Starred"]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setOnly(k)} className={`chip min-w-0 px-2 ${only === k ? "chip-on" : ""}`}>{l}</button>
          ))}
        </div>

        {loadErr ? <p className="rounded-xl bg-[#FDECEC] px-3 py-2 text-[13px] text-[#9A2A1C]">{loadErr} <button onClick={load} className="font-semibold underline">Retry</button></p> : null}

        {view === "map" ? (
          <NearMap groups={groups} pos={pos} radius={radius} onPick={(p) => { picked.current = true; setPos({ ...p, acc: 0, at: Date.now(), picked: true }); }} />
        ) : !data ? (
          <p className="py-6 text-center text-[13px] text-muted">Loading your businesses…</p>
        ) : !pos || !placed.length ? null : !inside.length ? (
          <div className="card flex flex-col items-center gap-1 p-5 text-center">
            <span className="text-[14px] font-semibold">Nothing within {fmtDist(radius)}</span>
            <span className="text-[13px] text-muted">{groups.length ? `The nearest is ${groups[0].building || groups[0].items[0].name}, ${fmtDist(groups[0].dist)} away.` : "None of your businesses are on the map yet."}</span>
            {groups.length ? <button onClick={() => setRadius(RADII.find((r) => r >= groups[0].dist) ?? 2000)} className="mt-1 text-[13px] font-semibold text-brand">Widen the search</button> : null}
          </div>
        ) : (
          <>
            <p className="text-[13px] text-muted"><span className="font-semibold text-ink">{count} business{count === 1 ? "" : "es"}</span> within {fmtDist(radius)}{inside.length < count ? `, in ${inside.length} place${inside.length === 1 ? "" : "s"}` : ""}</p>
            <div className="flex flex-col gap-2">
              {inside.map((g) => <GroupCard key={g.key} g={g} open={open.has(g.key) || g.items.length <= 3} onToggle={() => toggle(g.key)} />)}
            </div>
          </>
        )}

        {!top ? placeCard : null}
      </div>
    </div>
  );
}

function GroupCard({ g, open, onToggle }: { g: Group; open: boolean; onToggle: () => void }) {
  const one = !g.building;
  const head = one ? g.items[0].name : g.building;
  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-3 px-3.5 py-3">
        <span className="w-14 shrink-0 text-center"><span className="block text-[15px] font-bold leading-tight">{fmtDist(g.dist)}</span>{g.approx ? <span className="block text-[10px] font-semibold uppercase tracking-wide text-muted">approx.</span> : null}</span>
        {one ? (
          <Link href={`/leads/${g.items[0].id}`} className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold">{g.items[0].starred ? "★ " : ""}{head}</span>
            <Status s={g.items[0].status} />
          </Link>
        ) : (
          <button onClick={onToggle} className="min-w-0 flex-1 text-left">
            <span className="block truncate text-[15px] font-semibold">{head}</span>
            <span className="text-[12px] text-muted">{g.items.length} business{g.items.length === 1 ? "" : "es"} · {summary(g.items)}</span>
          </button>
        )}
        <a href={directions(g)} target="_blank" rel="noreferrer" aria-label={`Directions to ${head}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-edge text-brand"><Icon name="pin" size={17} /></a>
      </div>
      {!one && open ? (
        <div className="border-t border-line">
          {g.items.map((l) => (
            <Link key={l.id} href={`/leads/${l.id}`} className="flex items-center gap-2 border-b border-line px-3.5 py-2.5 last:border-0 hover:bg-paper">
              <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-medium">{l.starred ? "★ " : ""}{l.name}</span>{l.floor && l.floor !== "Floor not known" ? <span className="text-[12px] text-muted">{l.floor}</span> : null}</span>
              <Status s={l.status} />
            </Link>
          ))}
        </div>
      ) : null}
      {!one && !open ? <button onClick={onToggle} className="w-full border-t border-line py-2 text-[13px] font-semibold text-brand">Show all {g.items.length}</button> : null}
    </div>
  );
}

function Status({ s }: { s: string }) {
  const st = statusOf(s);
  return <span className="inline-block shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: st.bg, color: st.fg }}>{st.label}</span>;
}
function summary(items: NearLead[]) {
  const nv = items.filter((i) => i.status === "not_visited").length;
  return nv === items.length ? "none visited" : nv ? `${nv} not visited` : "all contacted";
}

/** The same, on a map: me, the radius, and a dot per building (number = businesses in it). */
function NearMap({ groups, pos, radius, onPick }: { groups: Group[]; pos: Pos | null; radius: number; onPick: (p: { lat: number; lng: number }) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null); // eslint-disable-line @typescript-eslint/no-explicit-any
  const layer = useRef<any>(null); // eslint-disable-line @typescript-eslint/no-explicit-any
  const [failed, setFailed] = useState(false);
  const pick = useRef(onPick);
  pick.current = onPick;
  const centred = useRef(false);

  useEffect(() => {
    let dead = false;
    loadLeaflet().then((Lf) => {
      if (dead || !box.current || map.current) return;
      const m = Lf.map(box.current).setView(pos ? [pos.lat, pos.lng] : [31.515, 74.345], pos ? 16 : 13);
      Lf.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(m);
      m.on("click", (e: { latlng: { lat: number; lng: number } }) => pick.current({ lat: e.latlng.lat, lng: e.latlng.lng }));
      map.current = m;
      layer.current = Lf.layerGroup().addTo(m);
      setTimeout(() => m.invalidateSize(), 50);
      draw();
    }).catch(() => setFailed(true));
    return () => { dead = true; map.current?.remove(); map.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const draw = () => {
    const Lf = window.L, m = map.current, g = layer.current;
    if (!Lf || !m || !g) return;
    g.clearLayers();
    for (const x of groups) {
      const open = x.items.filter((i) => i.status === "not_visited").length;
      const n = x.items.length;
      const icon = Lf.divIcon({ className: "", iconSize: [28, 28], iconAnchor: [14, 14],
        html: `<div style="width:28px;height:28px;border-radius:999px;background:${open ? "#0E5A3C" : "#6B7A70"};color:#fff;font:600 12px system-ui;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.3)${x.approx ? ";opacity:.75" : ""}">${n}</div>` });
      const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
      const list = x.items.slice(0, 12).map((i) => `<a href="/leads/${i.id}" style="display:block;padding:2px 0;color:#0E5A3C;font-weight:600">${esc(i.name)}</a>`).join("");
      Lf.marker([x.lat, x.lng], { icon }).addTo(g).bindPopup(
        `<div style="font:13px system-ui;max-width:220px"><div style="font-weight:700;margin-bottom:4px">${esc(x.building || x.items[0].name)}${pos ? ` · ${fmtDist(x.dist)}` : ""}</div>${list}${n > 12 ? `<div style="color:#6B7A70">+${n - 12} more</div>` : ""}<a href="${directions(x)}" target="_blank" rel="noreferrer" style="display:block;margin-top:6px">Directions ›</a></div>`);
    }
    if (pos) {
      Lf.circle([pos.lat, pos.lng], { radius, color: "#0E5A3C", weight: 1.5, fillOpacity: 0.05, dashArray: "5 5", interactive: false }).addTo(g);
      if (pos.acc > 15) Lf.circle([pos.lat, pos.lng], { radius: pos.acc, color: "#2563EB", weight: 0, fillOpacity: 0.12, interactive: false }).addTo(g);
      Lf.circleMarker([pos.lat, pos.lng], { radius: 7, color: "#fff", weight: 2.5, fillColor: pos.picked ? "#B45309" : "#2563EB", fillOpacity: 1, interactive: false }).addTo(g);
      if (!centred.current) { m.setView([pos.lat, pos.lng], radius <= 250 ? 17 : radius <= 500 ? 16 : radius <= 1000 ? 15 : 14); centred.current = true; }
    }
  };
  useEffect(draw); // eslint-disable-line react-hooks/exhaustive-deps

  if (failed) return <div className="card p-5 text-center text-[13px] text-muted">The map couldn&apos;t load here. The list still works.</div>;
  return (
    <div className="flex flex-col gap-1.5">
      <div ref={box} className="h-[60dvh] w-full overflow-hidden rounded-2xl border border-line" style={{ zIndex: 0 }} />
      <span className="text-[12px] text-muted">Numbers are businesses in each place; green ones have some not visited yet. Tap the map to look around a different spot.</span>
    </div>
  );
}
