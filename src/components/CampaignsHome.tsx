"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";

export type CampaignCard = {
  id: number; name: string; beat: string; total: number; worked: number; letters: number; showcause: number; registered: number; contacted: number;
  due: number; unseen: number; sourceFile: string | null; createdAt: string; resolved: number; starred: number;
};

const SEG = [
  { key: "worked", color: "#7FB3E8" }, { key: "letters", color: "#F5C26B" }, { key: "showcause", color: "#F08A6E" }, { key: "registered", color: "#4FBF85" },
] as const;

/** Leads home: your lists (campaigns) as cards, plus a search across every business. */
export function CampaignsHome({ campaigns, totalLeads }: { campaigns: CampaignCard[]; totalLeads: number }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const go = (e: React.FormEvent) => { e.preventDefault(); if (q.trim()) router.push(`/leads?q=${encodeURIComponent(q.trim())}`); };
  return (
    <div className="flex flex-col gap-4 px-5 pt-4 lg:px-0">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold lg:text-[28px]">Leads</h1>
          <p className="text-[13px] text-muted">{campaigns.length} list{campaigns.length === 1 ? "" : "s"} · {totalLeads} businesses</p>
        </div>
        <Link href="/import" className="btn btn-ghost min-h-10 shrink-0 px-3.5 text-[13px]"><Icon name="upload" size={16} />Import</Link>
      </div>

      <form onSubmit={go} className="flex h-12 items-center gap-2.5 rounded-[14px] border border-edge bg-white px-3.5 lg:max-w-xl">
        <Icon name="search" size={18} className="text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a business in any list: name, phone, building or ref no." className="min-w-0 flex-1 bg-transparent text-[15px] outline-none" enterKeyHint="search" />
        {q ? <button className="text-[13px] font-semibold text-brand">Search</button> : null}
      </form>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {campaigns.map((c) => {
          const notStarted = c.total - c.worked - c.letters - c.showcause - c.registered;
          return (
            <Link key={c.id} href={`/leads?c=${c.id}`} className="card flex min-w-0 flex-col gap-3 p-4 transition-shadow hover:shadow-[0_4px_16px_rgba(15,26,20,0.08)]">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[16px] font-semibold">{c.name}</div>
                  <div className="truncate text-[12px] text-muted">{c.beat}{c.sourceFile ? ` · ${c.sourceFile}` : ""}</div>
                </div>
                <span className="font-display shrink-0 text-[22px] font-semibold leading-none">{c.total}</span>
              </div>
              <span role="link" tabIndex={0} onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(`/leads?c=${c.id}&filter=contacted`); }}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); router.push(`/leads?c=${c.id}&filter=contacted`); } }}
                className="-my-1 flex items-center gap-2 rounded-lg bg-[#EEF9F1] px-2.5 py-1.5 text-[13px] hover:bg-[#E1F4E7]">
                <Icon name="check" size={14} strokeWidth={3} className="shrink-0 text-[#0B6B34]" />
                <span className="min-w-0 flex-1"><b className="font-semibold text-[#0B6B34]">{c.contacted} contacted</b> <span className="text-muted">· {Math.max(0, c.total - c.contacted)} not yet</span></span>
                <span className="shrink-0 text-[12px] font-semibold text-[#0B6B34]">See them ›</span>
              </span>
              <div className="flex h-2 gap-0.5 overflow-hidden rounded bg-[#E4E8E3]">
                {SEG.map((s) => (c[s.key] ? <div key={s.key} style={{ flex: c[s.key], background: s.color }} /> : null))}
                {notStarted > 0 ? <div style={{ flex: notStarted }} /> : null}
              </div>
              <div className="grid grid-cols-4 gap-1 text-center [&>div]:min-w-0">
                {[["Not visited", notStarted], ["Letters", c.letters], ["Show Cause", c.showcause], ["Registered", c.registered]].map(([l, n]) => (
                  <div key={l as string}><div className="text-[15px] font-semibold">{n}</div><div className="text-[10px] font-medium uppercase leading-tight tracking-wide text-muted [overflow-wrap:anywhere]">{l}</div></div>
                ))}
              </div>
              {c.due || c.unseen || c.starred || c.resolved ? (
                <div className="flex flex-wrap gap-1.5">
                  {c.starred ? <span className="flex items-center gap-1 rounded-md bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-bold text-[#92400E]"><Icon name="star" size={11} strokeWidth={2.6} />{c.starred} starred</span> : null}
                  {c.due ? <span className="rounded-md bg-[#FFF1D6] px-2 py-0.5 text-[11px] font-bold text-[#7A4300]">{c.due} letter{c.due === 1 ? "" : "s"} due</span> : null}
                  {c.unseen ? <span className="rounded-md bg-[#E3F3F1] px-2 py-0.5 text-[11px] font-bold text-[#0B4F4A]">{c.unseen} new from team</span> : null}
                  {c.resolved ? <span className="rounded-md bg-[#F1F3F0] px-2 py-0.5 text-[11px] font-semibold text-muted">{c.resolved} resolved</span> : null}
                </div>
              ) : null}
            </Link>
          );
        })}
        <Link href="/leads?c=all" className="card flex min-h-[120px] flex-col items-center justify-center gap-1 border-dashed p-4 text-center hover:bg-white">
          <span className="text-[15px] font-semibold">All businesses</span>
          <span className="text-[12px] text-muted">Every list together · {totalLeads}</span>
        </Link>
      </div>
      {campaigns.length === 0 ? <p className="card p-5 text-center text-[14px] text-muted">No lists yet. <Link href="/import" className="font-semibold text-brand">Import your first list</Link>.</p> : null}
    </div>
  );
}
