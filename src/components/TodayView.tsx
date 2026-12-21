"use client";
/**
 * Today: the same screen online (data from the server) and offline (data from the phone's copy).
 * Order is by what an officer needs first: find something, how the week is going, what to do now,
 * then progress and what the team did.
 */
import { useState } from "react";
import Link from "next/link";
import { Icon } from "./Icon";
import { Avatar, StatusPill } from "./ui";
import { SyncPill } from "./SyncStatus";
import { ActivityFeed } from "./ActivityFeed";
import { daysBetween, niceDate } from "@/lib/dates";
import type { FeedItem } from "@/lib/server";

export type DueRow = {
  id: number; name: string; location: string; area: string; address: string; status: string; nextFollowUp: string | null;
  phones: string; contactPerson: string; followUpNote: string; touch: "person" | "call" | "whatsapp"; lastKind: string | null; lastAt: string | null;
};
export type TodayModel = {
  me: { id: number; name: string; color: string };
  today: string; greeting: string; longDate: string; beats: string[];
  week: Record<"visits" | "contacts" | "letters", [number, number]>;
  due: DueRow[];
  noticeDue: number;
  /** businesses on my lists the office PC found registered in CBA, waiting for me to confirm */
  cbaFound?: number;
  unseen: number; unseenSummary: { name: string; n: number }[];
  mentions: { id: number; leadId: number; leadName: string; by: string | null; note: string }[];
  starred: { id: number; name: string; status: string; where: string }[];
  lists: { id: number; name: string; total: number; byStatus: Record<string, number> }[];
  recent: FeedItem[];
};

const TABS = [
  { k: "", label: "All" },
  { k: "person", label: "In person" },
  { k: "call", label: "Called" },
  { k: "whatsapp", label: "WhatsApp" },
] as const;
const TOUCH_COLOR = { person: "#0E5A3C", call: "#1D4ED8", whatsapp: "#16A34A" } as const;
const LAST_WORD: Record<string, string> = { visit: "Visited", visit_in: "Came to office", call_out: "Called", call_in: "They called", whatsapp: "WhatsApp", info: "Info received" };
const SEGMENTS = [
  { label: "Not visited", keys: ["not_visited", "needs_verification"], color: "#D5DCD6" },
  { label: "Contacted", keys: ["contacted", "info_collected"], color: "#7FB3E8" },
  { label: "Letters", keys: ["letter1", "reminder1", "final"], color: "#F5C26B" },
  { label: "Show cause", keys: ["showcause", "escalate"], color: "#F08A6E" },
  { label: "Registered", keys: ["reg_in_progress", "registered"], color: "#3FAE73" },
];
const SHOW = 6;

const cap = (s: string) => s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
function ago(at: string | null, today: string) {
  if (!at) return "";
  const n = daysBetween(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date(at)), today);
  return n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;
}

export function TodayView({ m, initialTab = "" }: { m: TodayModel; initialTab?: string }) {
  const [tab, setTab] = useState<string>(TABS.some((t) => t.k === initialTab) ? initialTab : "");
  const [all, setAll] = useState(false);
  const shown = tab ? m.due.filter((l) => l.touch === tab) : m.due;
  const first = cap(m.me.name.split(" ")[0]);
  const registered = m.lists.reduce((a, l) => a + (l.byStatus.reg_in_progress ?? 0) + (l.byStatus.registered ?? 0), 0);

  return (
    <div className="flex flex-col gap-5 px-5 pb-6 pt-5 lg:px-0 lg:pt-4">
      {/* greeting + search */}
      <header className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-medium uppercase tracking-wide text-muted">{m.longDate}</p>
            <h1 className="font-display text-[26px] font-semibold leading-tight lg:text-[30px]">{m.greeting}, {first}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              {m.beats.map((b) => <span key={b} className="text-[12px] font-semibold text-brand">{b}</span>)}
              <SyncPill compact />
            </div>
          </div>
          <Link href="/more" aria-label="Account" className="lg:hidden"><Avatar name={m.me.name} color={m.me.color} size={42} /></Link>
        </div>
        <form action="/leads" className="flex h-12 items-center gap-2.5 rounded-2xl border border-edge bg-white px-4 shadow-[0_1px_2px_rgba(16,24,20,0.04)] focus-within:border-brand">
          <Icon name="search" size={18} className="text-muted" />
          <input name="q" placeholder="Search a business, phone or ref no." className="min-w-0 flex-1 bg-transparent text-[15px] outline-none" />
        </form>
      </header>

      {/* this week */}
      <section aria-label="This week" className="grid grid-cols-4 overflow-hidden rounded-2xl border border-line bg-white">
        <Stat label="Visits" v={m.week.visits} href="/activity?k=visits&who=me" />
        <Stat label="Calls & WA" v={m.week.contacts} href="/activity?k=calls&who=me" />
        <Stat label="Letters" v={m.week.letters} href="/activity?k=notices&who=me" />
        <Link href="/leads?filter=registered" className="flex flex-col items-center justify-center gap-0.5 px-1 py-3 text-center">
          <span className="font-display text-[22px] font-semibold leading-none text-[#1E7A4C]">{registered}</span>
          <span className="text-[11px] font-medium text-muted">Registered</span>
          <span className="text-[10px] text-muted">all lists</span>
        </Link>
      </section>

      {/* quick actions */}
      <section className="grid grid-cols-4 gap-2">
        <Action href="/near" icon="locate" label="Near me" tone="brand" />
        <Action href="/plan?n=10" icon="pin" label="Plan visits" />
        <Action href="/directory" icon="shield" label="Is it registered?" />
        <Action href="/leads/new" icon="plus" label="Add business" />
      </section>

      {/* only when there's something to say */}
      {m.mentions.length || m.unseen || m.noticeDue || m.cbaFound ? (
        <section className="flex flex-col gap-2">
          {m.mentions.map((x) => (
            <Link key={x.id} href={`/leads/${x.leadId}`} className="flex items-center gap-3 rounded-2xl border border-[#DDD3F7] bg-[#F7F4FE] px-3.5 py-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#6D28D9] font-display text-[16px] font-bold text-white">@</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px]"><b>{x.by ?? "Someone"}</b> mentioned you on <b>{x.leadName}</b></span>
                <span className="block truncate text-[12px] text-muted">{x.note}</span>
              </span>
            </Link>
          ))}
          {m.unseen ? (
            <Link href="/leads?filter=unseen" className="flex items-center gap-3 rounded-2xl border border-[#BFE3DE] bg-[#EEF8F6] px-3.5 py-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0F766E] text-white"><Icon name="eye" size={17} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold">Since you last looked</span>
                <span className="block truncate text-[12px] text-soft">{m.unseenSummary.length ? m.unseenSummary.map((s) => `${cap(s.name.split(" ")[0])} updated ${s.n}`).join(" · ") : `${m.unseen} businesses have new activity`}</span>
              </span>
              <Icon name="chevron" size={16} className="-rotate-90 text-muted" />
            </Link>
          ) : null}
          {m.cbaFound ? (
            <Link href="/directory#found" className="flex items-center gap-3 rounded-2xl border border-[#BFE3CB] bg-[#F1FAF4] px-3.5 py-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0B5A33] text-white"><Icon name="shield" size={17} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold">{m.cbaFound} found registered in CBA</span>
                <span className="block truncate text-[12px] text-soft">Businesses on your lists: confirm each one</span>
              </span>
              <span className="shrink-0 text-[13px] font-semibold text-[#0B5A33]">Check</span>
            </Link>
          ) : null}
          {m.noticeDue ? (
            <Link href="/leads?filter=due" className="flex items-center gap-3 rounded-2xl border border-[#F1DDB0] bg-[#FFF8EA] px-3.5 py-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F5C26B] text-[#5A3100]"><Icon name="doc" size={17} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold">{m.noticeDue} due a next letter</span>
                <span className="block text-[12px] text-soft">Last letter was over a week ago</span>
              </span>
              <span className="shrink-0 text-[13px] font-semibold text-[#8A4B00]">Generate</span>
            </Link>
          ) : null}
        </section>
      ) : null}

      {/* follow-ups */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between">
          <h2 className="font-display text-[18px] font-semibold">Needs you today</h2>
          {m.due.length ? <span className="text-[13px] text-muted">{m.due.length} follow-up{m.due.length === 1 ? "" : "s"}</span> : null}
        </div>
        {m.due.length ? (
          <>
            <div role="tablist" aria-label="How you were in touch" className="grid grid-cols-4 gap-1 rounded-xl bg-[#E9ECE8] p-1">
              {TABS.map((t) => {
                const n = t.k ? m.due.filter((l) => l.touch === t.k).length : m.due.length;
                const on = tab === t.k;
                return (
                  <button key={t.k} role="tab" aria-selected={on} onClick={() => { setTab(t.k); setAll(false); }}
                    className={`flex min-h-10 flex-col items-center justify-center rounded-lg px-1 leading-tight ${on ? "bg-white shadow-sm" : ""} ${!n && !on ? "opacity-45" : ""}`}>
                    <span className={`text-[12px] font-semibold ${on ? "text-ink" : "text-soft"}`}>{t.label}</span>
                    <span className={`text-[11px] ${on ? "text-brand" : "text-muted"}`}>{n}</span>
                  </button>
                );
              })}
            </div>
            {shown.length ? (
              <div className="overflow-hidden rounded-2xl border border-line bg-white">
                {(all ? shown : shown.slice(0, SHOW)).map((l) => <DueItem key={l.id} l={l} today={m.today} />)}
                {shown.length > SHOW ? (
                  <button onClick={() => setAll(!all)} className="flex min-h-11 w-full items-center justify-center gap-1 border-t border-line text-[13px] font-semibold text-brand">
                    {all ? "Show fewer" : `Show all ${shown.length}`}<Icon name="chevron" size={14} className={all ? "rotate-180" : ""} />
                  </button>
                ) : null}
              </div>
            ) : <p className="rounded-2xl border border-line bg-white p-4 text-[13px] text-muted">Nothing due in this group.</p>}
          </>
        ) : (
          <div className="flex items-center gap-3 rounded-2xl border border-line bg-white p-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-brand"><Icon name="check" size={18} strokeWidth={2.6} /></span>
            <span className="text-[13px] text-soft">All caught up. Follow-ups for businesses you&apos;ve visited, called or messaged show up here.</span>
          </div>
        )}
      </section>

      {/* starred */}
      {m.starred.length ? (
        <section className="flex flex-col gap-2.5">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-[18px] font-semibold">Starred</h2>
            <Link href="/leads?filter=starred" className="text-[13px] font-semibold text-brand">See all</Link>
          </div>
          <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 lg:mx-0 lg:px-0">
            {m.starred.map((l) => (
              <Link key={l.id} href={`/leads/${l.id}`} className="flex w-[200px] shrink-0 flex-col gap-1.5 rounded-2xl border border-line bg-white p-3">
                <span className="flex items-center gap-1.5"><Icon name="star" size={13} strokeWidth={2.4} className="shrink-0 fill-[#F59E0B] text-[#D97706]" /><span className="truncate text-[14px] font-semibold">{l.name}</span></span>
                <span className="truncate text-[12px] text-muted">{l.where || "—"}</span>
                <StatusPill status={l.status} />
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/* lists */}
      {m.lists.length ? (
        <section className="flex flex-col gap-2.5">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-[18px] font-semibold">Your lists</h2>
            <Link href="/leads" className="text-[13px] font-semibold text-brand">All lists</Link>
          </div>
          <div className="overflow-hidden rounded-2xl border border-line bg-white">
            {m.lists.slice(0, 4).map((c) => {
              const worked = c.total - (c.byStatus.not_visited ?? 0) - (c.byStatus.needs_verification ?? 0);
              const pct = c.total ? Math.round((worked / c.total) * 100) : 0;
              return (
                <Link key={c.id} href={`/leads?c=${c.id}`} className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-0 hover:bg-[#FAFBF9]">
                  <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{c.name}</span>
                    <span className="shrink-0 text-[12px] text-muted"><b className="text-ink">{worked}</b> of {c.total} worked · {pct}%</span>
                  </span>
                  <span className="flex h-1.5 gap-px overflow-hidden rounded-full bg-[#EEF1ED]">
                    {SEGMENTS.map((s) => { const n = s.keys.reduce((a, k) => a + (c.byStatus[k] ?? 0), 0); return n ? <span key={s.label} style={{ flex: n, background: s.color }} /> : null; })}
                  </span>
                </Link>
              );
            })}
            <div className="flex flex-wrap gap-x-3 gap-y-1 bg-[#FAFBF9] px-4 py-2">
              {SEGMENTS.map((s) => <span key={s.label} className="flex items-center gap-1 text-[11px] text-muted"><span className="h-2 w-2 rounded-full" style={{ background: s.color }} />{s.label}</span>)}
            </div>
          </div>
        </section>
      ) : (
        <div className="rounded-2xl border border-dashed border-edge bg-white p-5 text-center">
          <p className="text-[14px] font-semibold">No lists yet</p>
          <p className="mt-1 text-[13px] text-muted">Import an Excel or CSV list of businesses to start.</p>
          <Link href="/import" className="btn btn-primary mt-3 min-h-11">Import a list</Link>
        </div>
      )}

      {/* team activity */}
      {m.recent.length ? (
        <section className="flex flex-col gap-2.5">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-[18px] font-semibold">Recent activity</h2>
            <Link href="/activity" className="text-[13px] font-semibold text-brand">See all</Link>
          </div>
          <div className="overflow-hidden rounded-2xl border border-line bg-white">
            <ActivityFeed items={m.recent.slice(0, 5)} meId={m.me.id} today={m.today} grouped={false} />
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Stat({ label, v, href }: { label: string; v: [number, number]; href: string }) {
  const [now, last] = v;
  const diff = now - last;
  return (
    <Link href={href} className="flex flex-col items-center justify-center gap-0.5 border-r border-line px-1 py-3 text-center">
      <span className="font-display text-[22px] font-semibold leading-none">{now}</span>
      <span className="text-[11px] font-medium text-muted">{label}</span>
      <span className={`text-[10px] font-semibold ${diff > 0 ? "text-[#1E7A4C]" : diff < 0 ? "text-[#B45309]" : "text-muted"}`}>
        {last === 0 && now === 0 ? "this week" : diff === 0 ? "same as last wk" : `${diff > 0 ? "▲" : "▼"} ${Math.abs(diff)} vs last wk`}
      </span>
    </Link>
  );
}

function Action({ href, icon, label, tone }: { href: string; icon: string; label: string; tone?: "brand" }) {
  return (
    <Link href={href} className={`flex flex-col items-start gap-2 rounded-2xl p-3 ${tone === "brand" ? "bg-brand text-white" : "border border-line bg-white"}`}>
      <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${tone === "brand" ? "bg-white/15" : "bg-brand-tint text-brand"}`}><Icon name={icon} size={18} /></span>
      <span className="text-[13px] font-semibold leading-tight">{label}</span>
    </Link>
  );
}

function DueItem({ l, today }: { l: DueRow; today: string }) {
  const late = l.nextFollowUp ? daysBetween(l.nextFollowUp, today) : 0;
  const tel = l.phones ? l.phones.split(/[,/;]/)[0].replace(/[^\d+]/g, "") : "";
  return (
    <div className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-0">
      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: TOUCH_COLOR[l.touch] }} title={l.touch} />
      <Link href={`/leads/${l.id}`} className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold">{l.name}</span>
        <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px]">
          <span className="shrink-0 sm:hidden"><StatusPill status={l.status} /></span>
          <span className={`shrink-0 font-semibold ${late > 0 ? "text-[#B4410F]" : "text-[#1D4ED8]"}`}>{late > 0 ? `${late}d overdue` : `Due ${niceDate(l.nextFollowUp!)}`}</span>
          {l.lastKind ? <span className="truncate text-muted">· {LAST_WORD[l.lastKind] ?? "Contacted"} {ago(l.lastAt, today)}</span> : null}
        </span>
        {l.followUpNote ? <span className="mt-0.5 block truncate text-[12px] text-soft">{l.followUpNote}</span> : null}
      </Link>
      <span className="hidden shrink-0 sm:inline-flex"><StatusPill status={l.status} /></span>
      {tel ? (
        <a href={`tel:${tel}`} aria-label={`Call ${l.name}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-tint text-brand"><Icon name="phone" size={17} /></a>
      ) : null}
    </div>
  );
}
