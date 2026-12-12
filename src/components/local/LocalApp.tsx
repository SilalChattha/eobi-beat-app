"use client";
/**
 * The app drawn from the phone's copy (no server needed). The service worker sends a page here
 * (/local?u=/leads/12) when there's no connection or the server is too slow to answer; the same screens are
 * shown with the phone's data, and every change goes into the sync queue.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { LocalModeProvider } from "@/lib/local/mode";
import { loadLocal, listProps, leadProps, campaignCards, todayLocal, type LocalData } from "@/lib/local/views";
import { LOCAL_CHANGED, useSync } from "@/lib/local/status";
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
import { StatusPill } from "@/components/ui";
import { niceDate, daysBetween } from "@/lib/dates";
import { directoryOnPhone } from "@/lib/local/directory";
import { LocalGenerate } from "./LocalGenerate";
import { LocalPdf } from "./LocalPdf";
import { LocalNewLead } from "./LocalNewLead";
import type { FeedItem } from "@/lib/server";

/** Paths these screens can show from the phone's copy. */
export function localSupports(path: string) {
  const p = path.split("?")[0];
  return p === "/" || p === "/leads" || p === "/leads/new" || /^\/leads\/-?\d+$/.test(p) || p === "/directory" || p === "/notices/new" || p === "/view" || p === "/activity";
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
      go(url.pathname + url.search);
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
      <div className={`mx-auto w-full max-w-xl lg:max-w-3xl ${nav ? "pb-28" : ""}`}>{body}</div>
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
  return chrome(<NotHere what="This screen needs a connection." path={target} />);
}

/** A business created offline has a negative id until it syncs; follow it to its real id afterwards. */
function resolveId(d: LocalData, id: number) {
  if (id > 0) return id;
  const real = d.meta.temp[String(id)];
  return real && d.leads.some((l) => l.id === real) ? real : id;
}

function go(path: string) {
  if (localSupports(path)) location.assign(localHref(path));
  else location.assign(path); // needs the server: try it (the service worker shows a message if it can't)
}

function SavedBar({ target }: { target: string }) {
  const s = useSync();
  return (
    <div className="sticky top-0 z-40 flex items-center gap-2 border-b border-[#E8C77A] bg-[#FFF8E8] px-4 py-1.5">
      <Icon name="wifiOff" size={14} className="shrink-0 text-[#7A4300]" />
      <span className="min-w-0 flex-1"><SyncPill compact /></span>
      {s.online && !s.slow ? <a href={target} onClick={(e) => { e.preventDefault(); e.stopPropagation(); location.assign(target); }} className="shrink-0 text-[12px] font-semibold text-brand">Open live</a> : <span className="shrink-0 text-[11px] font-semibold text-[#7A4300]">Saved copy</span>}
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
        {s.online ? <button onClick={() => location.assign(path.startsWith("/local") ? "/" : path)} className="btn btn-primary min-h-11">Try with connection</button> : null}
      </div>
    </div>
  );
}

const TABS = [{ k: "", label: "All" }, { k: "person", label: "In person" }, { k: "call", label: "Called" }, { k: "whatsapp", label: "WhatsApp only" }] as const;
const LAST_WORD: Record<string, string> = { visit: "Visited", visit_in: "Came to office", call_out: "Called", call_in: "They called", whatsapp: "WhatsApp", info: "Info received" };

function LocalToday({ d }: { d: LocalData }) {
  const t = useMemo(() => todayLocal(d), [d]);
  const [tab, setTab] = useState<string>("");
  const shown = tab ? t.due.filter((l) => l.touch === tab) : t.due;
  const feed: FeedItem[] = t.recent.map((a) => {
    const l = d.leads.find((x) => x.id === a.leadId);
    return { id: a.id, kind: a.kind, outcome: a.outcome, note: a.note, meta: a.meta as never, at: a.at, userId: a.userId, userName: a.userName, userColor: a.userColor,
      leadId: a.leadId, leadName: a.leadName, location: l?.location ?? "", area: l?.area ?? "", categories: a.meta?.categories ?? [], where: [l?.location, l?.area].filter(Boolean).join(" · ") };
  });
  return (
    <div className="flex flex-col gap-4 px-4 pt-4 lg:px-0">
      <div>
        <h1 className="font-display text-2xl font-semibold">Good to go, {t.me.name.split(" ")[0]}</h1>
        <p className="text-[13px] text-muted">Working from the copy on this phone. Everything you save syncs by itself.</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Link href="/leads" className="card flex items-center gap-2.5 p-3"><Icon name="list" size={18} className="text-brand" /><span className="text-[14px] font-semibold">Lists</span></Link>
        <Link href="/directory" className="card flex items-center gap-2.5 p-3"><Icon name="shield" size={18} className="text-brand" /><span className="text-[14px] font-semibold">Check a business</span></Link>
      </div>
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-[17px] font-semibold">Needs you today</h2>
        <span className="text-[13px] text-muted">{t.due.length}</span>
      </div>
      {t.due.length ? (
        <div role="tablist" className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4">
          {TABS.map((x) => {
            const n = x.k ? t.due.filter((l) => l.touch === x.k).length : t.due.length;
            return <button key={x.k} role="tab" aria-selected={tab === x.k} onClick={() => setTab(x.k)} className={`chip shrink-0 ${tab === x.k ? "chip-on" : ""} ${!n && tab !== x.k ? "opacity-50" : ""}`}>{x.label} · {n}</button>;
          })}
        </div>
      ) : <p className="card p-4 text-[13px] text-muted">Nothing due. Follow-ups for businesses you&apos;ve called, visited or messaged show up here.</p>}
      <div className="flex flex-col gap-2">
        {shown.slice(0, 100).map((l) => {
          const late = l.nextFollowUp ? daysBetween(l.nextFollowUp, t.today) : 0;
          const ago = l.lastAt ? daysBetween(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date(l.lastAt)), t.today) : null;
          return (
            <Link key={l.id} href={`/leads/${l.id}`} className="card flex flex-col gap-1 p-3.5">
              <span className="truncate text-[15px] font-semibold">{l.name}</span>
              <span className="flex flex-wrap items-center gap-2 text-[12px] text-muted"><StatusPill status={l.status} />{late > 0 ? `Overdue ${late} day${late === 1 ? "" : "s"}` : `Due ${niceDate(l.nextFollowUp!)}`}</span>
              {l.lastKind ? <span className="truncate text-[12px] text-muted">{LAST_WORD[l.lastKind] ?? "Contacted"} {ago === null ? "" : ago <= 0 ? "today" : ago === 1 ? "yesterday" : `${ago} days ago`}{l.followUpNote ? ` · ${l.followUpNote}` : ""}</span> : null}
            </Link>
          );
        })}
      </div>
      {feed.length ? (
        <>
          <h2 className="mt-1 font-display text-[17px] font-semibold">Recent activity</h2>
          <div className="card overflow-hidden"><ActivityFeed items={feed} meId={t.me.id} today={t.today} grouped={false} /></div>
        </>
      ) : null}
    </div>
  );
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
