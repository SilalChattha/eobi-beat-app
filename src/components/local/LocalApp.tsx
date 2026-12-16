"use client";
/**
 * The app drawn from the phone's copy (no server needed). The service worker sends a page here
 * (/local?u=/leads/12) when there's no connection or the server is too slow to answer; the same screens are
 * shown with the phone's data, and every change goes into the sync queue.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { LocalModeProvider } from "@/lib/local/mode";
import { loadLocal, nearLocal, listProps, leadProps, campaignCards, todayLocal, todayModel, type LocalData } from "@/lib/local/views";
import { TodayView } from "@/components/TodayView";
import { LOCAL_CHANGED, getSync, liveHref, useSync } from "@/lib/local/status";
import { startSync } from "@/lib/local/sync";
import { warmPdf } from "@/lib/local/letters";
import { LeadsList } from "@/components/LeadsList";
import { LeadView } from "@/components/LeadView";
import { CampaignsHome } from "@/components/CampaignsHome";
import { DirectoryCheck } from "@/components/DirectoryTools";
import { ActivityFeed } from "@/components/ActivityFeed";
import { BottomNav } from "@/components/BottomNav";
import { SyncPill } from "@/components/SyncStatus";
import { Icon } from "@/components/Icon";
import { directoryOnPhone } from "@/lib/local/directory";
import { LocalGenerate } from "./LocalGenerate";
import { LocalPdf } from "./LocalPdf";
import { LocalNewLead } from "./LocalNewLead";
import { NearMe } from "@/components/NearMe";
import type { FeedItem } from "@/lib/server";

/** Paths these screens can show from the phone's copy. */
export function localSupports(path: string) {
  const p = path.split("?")[0];
  return p === "/" || p === "/leads" || p === "/leads/new" || /^\/leads\/-?\d+$/.test(p) || p === "/directory" || p === "/notices/new" || p === "/view" || p === "/activity" || p === "/near";
}
export const localHref = (path: string) => `/local?u=${encodeURIComponent(path)}`;

export function LocalApp() {
  return <LocalModeProvider><App /></LocalModeProvider>;
}

function App() {
  const [target, setTarget] = useState<string | null>(null);
  const [d, setD] = useState<LocalData | null>(null);
  const [missing, setMissing] = useState(false);
  const sync = useSync();

  useEffect(() => {
    setTarget(new URLSearchParams(location.search).get("u") || "/");
    startSync();
    warmPdf();
  }, []);

  const reload = useCallback(async () => {
    const data = await loadLocal();
    if (!data.meta.me || !data.meta.cursor) { setMissing(true); return; }
    setMissing(false);
    setD(data);
  }, []);
  useEffect(() => {
    void reload();
    let t: ReturnType<typeof setTimeout> | null = null;
    const changed = () => { if (t) clearTimeout(t); t = setTimeout(() => void reload(), 120); };
    window.addEventListener(LOCAL_CHANGED, changed);
    return () => window.removeEventListener(LOCAL_CHANGED, changed);
  }, [reload]);

  // links open the next screen from the saved copy too (a full load of this page, straight from the phone)
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/local")) return;
      e.preventDefault(); e.stopPropagation();
      void go(url.pathname + url.search);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  if (!target) return null;
  const url = new URL(target, "http://x");
  const path = url.pathname, sp = url.searchParams;

  if (missing) return <NoCopy path={target} online={sync.online} />;
  if (!d) return <div className="flex min-h-dvh items-center justify-center text-[14px] text-muted">Opening the saved copy…</div>;

  const bar = <SavedBar target={target} />;
  const chrome = (body: React.ReactNode, nav = true) => (
    <div className="min-h-dvh">
      {bar}
      <div className={`mx-auto w-full max-w-2xl ${nav ? "pb-28" : ""}`}>{body}</div>
      {nav ? <BottomNav /> : null}
    </div>
  );

  if (path === "/") return chrome(<LocalToday d={d} />);
  if (path === "/leads") {
    if (!sp.get("c") && !sp.get("q") && !sp.get("filter")) return chrome(<CampaignsHome {...campaignCards(d)} />);
    return chrome(<LeadsList key={target} {...listProps(d, sp)} />);
  }
  if (path === "/leads/new") return chrome(<LocalNewLead d={d} campaignId={Number(sp.get("c")) || undefined} />, false);
  const m = path.match(/^\/leads\/(-?\d+)$/);
  if (m) {
    const id = resolveId(d, Number(m[1]));
    const props = leadProps(d, id);
    if (!props) return chrome(<NotHere what="This business isn't on this phone yet." path={target} />);
    return chrome(<LeadView key={id} {...props} />, false);
  }
  if (path === "/directory") return chrome(<LocalDirectory />);
  if (path === "/notices/new") return chrome(<LocalGenerate d={d} ids={(sp.get("ids") ?? "").split(",").map(Number).filter(Boolean)} />, false);
  if (path === "/view") return <LocalPdf d={d} src={sp.get("src") ?? ""} name={sp.get("name") ?? "EOBI notice"} back={sp.get("back") ?? "/"} />;
  if (path === "/activity") return chrome(<LocalActivity d={d} />);
  if (path === "/near") return chrome(<NearMe local initial={nearLocal(d)} />);
  return chrome(<NotHere what="This screen needs a connection." path={target} />);
}

/** A business created offline has a negative id until it syncs; follow it to its real id afterwards. */
function resolveId(d: LocalData, id: number) {
  if (id > 0) return id;
  const real = d.meta.temp[String(id)];
  return real && d.leads.some((l) => l.id === real) ? real : id;
}

/** Is the server answering quickly right now? (a 1.5 s look; a recent quick answer counts) */
async function quick(): Promise<boolean> {
  const s = getSync();
  if (!s.online) return false;
  if (!s.slow && Date.now() - (s.fastAt ?? 0) < 30_000) return true;
  const t = new Promise<boolean>((res) => setTimeout(() => res(false), 1500));
  const ping = fetch(`/api/ping?_=${Date.now()}`, { cache: "no-store" }).then((r) => r.status === 204 || r.ok).catch(() => false);
  return Promise.race([ping, t]);
}

async function go(path: string) {
  // a good connection again: back to the live app; a weak or no connection: the next screen from the saved copy
  if (await quick()) location.assign(liveHref(path));
  else if (localSupports(path)) location.assign(localHref(path));
  else location.assign(path); // needs the server: try it (the service worker shows a message if it can't)
}

function SavedBar({ target }: { target: string }) {
  const s = useSync();
  return (
    <div className={`sticky top-0 z-40 flex items-center gap-2 border-b px-4 py-1.5 ${s.online ? "border-line bg-white/95 backdrop-blur" : "border-[#E8C77A] bg-[#FFF8E8]"}`}>
      {s.online ? null : <Icon name="wifiOff" size={14} className="shrink-0 text-[#7A4300]" />}
      <span className="min-w-0 flex-1"><SyncPill compact /></span>
      {s.online && !s.slow ? <a href={target} onClick={(e) => { e.preventDefault(); e.stopPropagation(); location.assign(liveHref(target)); }} className="shrink-0 text-[12px] font-semibold text-brand">Open live</a> : <span className="shrink-0 text-[11px] font-semibold text-[#7A4300]">Saved copy</span>}
    </div>
  );
}

function NoCopy({ path, online }: { path: string; online: boolean }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <Icon name="wifiOff" size={34} className="text-muted" />
      <h1 className="font-display text-xl font-semibold">Nothing saved on this phone yet</h1>
      <p className="text-[14px] text-soft">Open the app once with a connection and your beats are saved here automatically, so they work offline next time.</p>
      {online ? <button onClick={() => location.assign(path)} className="btn btn-primary min-h-11">Open the app</button> : <p className="text-[13px] text-muted">Waiting for a connection…</p>}
    </div>
  );
}

function NotHere({ what, path }: { what: string; path: string }) {
  const s = useSync();
  return (
    <div className="mx-5 mt-8 flex flex-col items-center gap-3 rounded-2xl border border-line bg-white p-6 text-center lg:mx-0">
      <Icon name="wifiOff" size={28} className="text-muted" />
      <p className="text-[15px] font-semibold">{what}</p>
      <p className="text-[13px] text-soft">Lists, businesses, visits, the directory check and offline notices all work without a connection.</p>
      <div className="flex gap-2">
        <Link href="/" className="btn btn-ghost min-h-11">Today</Link>
        {s.online ? <button onClick={() => location.assign(liveHref(path.startsWith("/local") ? "/" : path))} className="btn btn-primary min-h-11">Try with connection</button> : null}
      </div>
    </div>
  );
}

function LocalToday({ d }: { d: LocalData }) {
  const m = useMemo(() => todayModel(d), [d]);
  return <TodayView m={m} />;
}

function LocalActivity({ d }: { d: LocalData }) {
  const t = useMemo(() => todayLocal(d), [d]);
  const items: FeedItem[] = d.activities.filter((a) => a.kind !== "import").sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200).map((a) => {
    const l = d.leads.find((x) => x.id === a.leadId); const u = d.team.find((x) => x.id === a.userId);
    return { id: a.id, kind: a.kind, outcome: a.outcome, note: a.note, meta: a.meta as never, at: a.at, userId: a.userId, userName: u?.name ?? "Someone", userColor: u?.color ?? "#5B675F",
      leadId: a.leadId, leadName: l?.name ?? "", location: l?.location ?? "", area: l?.area ?? "", categories: a.meta?.categories ?? [], where: [l?.location, l?.area].filter(Boolean).join(" · ") };
  });
  return (
    <div className="flex flex-col gap-3 px-4 pt-4 lg:px-0">
      <h1 className="font-display text-2xl font-semibold">Recent activity</h1>
      <ActivityFeed items={items} meId={t.me.id} today={t.today} />
    </div>
  );
}

function LocalDirectory() {
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => { void directoryOnPhone().then(setHas); }, []);
  return (
    <div className="flex flex-col gap-3 px-4 pt-4 lg:px-0">
      <h1 className="font-display text-2xl font-semibold">Registration check</h1>
      {has === false ? <p className="card p-4 text-[13px] text-soft">The region directory isn&apos;t on this phone yet. It downloads by itself the next time there&apos;s a good connection.</p> : null}
      <DirectoryCheck hasDirectory={!!has} />
    </div>
  );
}
