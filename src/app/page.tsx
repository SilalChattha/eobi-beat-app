import Link from "next/link";
import { requireMe } from "@/lib/session";
import { todayData, myBeats } from "@/lib/server";
import { Shell } from "@/components/BottomNav";
import { Icon } from "@/components/Icon";
import { Avatar, Empty, StatusPill } from "@/components/ui";
import { Live } from "@/components/Live";
import { SyncBadge } from "@/components/SyncBadge";
import { daysBetween, niceDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

const SEGMENTS = [
  { label: "Not visited", keys: ["not_visited", "needs_verification"], color: "#3A7A5D" },
  { label: "Contacted", keys: ["contacted", "info_collected"], color: "#7FB3E8" },
  { label: "Letters", keys: ["letter1", "reminder1", "final"], color: "#F5C26B" },
  { label: "Show cause", keys: ["showcause", "escalate"], color: "#F08A6E" },
  { label: "Registered", keys: ["reg_in_progress", "registered"], color: "#8FE0B0" },
];

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Asia/Karachi" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export default async function Today() {
  const me = await requireMe();
  const [d, beats] = await Promise.all([todayData(me), myBeats(me)]);
  const longDate = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Karachi" }).format(new Date());
  const [main, ...rest] = d.campaigns;
  return (
    <Shell>
      <Live />
      <header className="flex flex-col gap-3 px-5 pt-5">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[12px] font-medium text-muted">{longDate}</div>
            <h1 className="font-display text-2xl font-semibold">{greeting()}, {me.name.split(" ")[0]}</h1>
          </div>
          <Link href="/more" aria-label="Account"><Avatar name={me.name} color={me.color} size={44} /></Link>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {beats.map((b) => <span key={b.id} className="rounded-full bg-brand-tint px-2.5 py-1 text-[12px] font-semibold text-brand">{b.name}</span>)}
          <SyncBadge />
        </div>
        <form action="/leads" className="flex h-12 items-center gap-2.5 rounded-[14px] border border-edge bg-white px-3.5">
          <Icon name="search" size={18} className="text-muted" />
          <input name="q" placeholder="Search business, phone or ref no." className="flex-1 bg-transparent text-[15px] outline-none" />
        </form>
      </header>

      <div className="flex flex-col gap-3 px-5 pt-4">
        {d.unseen > 0 ? (
          <Link href="/leads?filter=unseen" className="flex items-center gap-3 rounded-[14px] border border-[#A7D8D2] bg-[#E3F3F1] p-3">
            <span className="flex-1">
              <span className="block text-[14px] font-semibold text-[#0B4F4A]">Since you last looked</span>
              <span className="block text-[12px] text-[#255E58]">{d.unseenSummary.length ? d.unseenSummary.map((s) => `${s.name.split(" ")[0]} updated ${s.n} business${s.n === 1 ? "" : "es"}`).join(" · ") : `${d.unseen} businesses have new activity`}</span>
            </span>
            <span className="text-[13px] font-semibold text-[#0F766E]">Review</span>
          </Link>
        ) : null}

        {d.mentions.map((m) => (
          <Link key={m.id} href={`/leads/${m.leadId}`} className="card flex gap-3 p-3">
            <span className="mt-0.5 font-display text-lg font-bold text-[#6D28D9]">@</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px]"><b>{m.by ?? "Someone"}</b> mentioned you on <b>{m.leadName}</b></span>
              <span className="block truncate text-[12px] text-muted">{m.note}</span>
            </span>
          </Link>
        ))}

        {main ? (
          <Link href={`/leads?c=${main.id}`} className="flex flex-col gap-2.5 rounded-[20px] bg-brand p-4 text-white">
            <div className="flex items-baseline justify-between text-[13px] text-[#CDE5D7]"><span className="font-medium">{main.name}</span><span>{main.total} leads</span></div>
            <div className="flex items-baseline gap-2">
              <span className="font-display text-[40px] font-semibold leading-none">{main.total - (main.byStatus.not_visited ?? 0) - (main.byStatus.needs_verification ?? 0)}</span>
              <span className="text-[14px] text-[#CDE5D7]">worked so far</span>
            </div>
            <div className="flex h-2 gap-0.5 overflow-hidden rounded">
              {SEGMENTS.map((s) => { const n = s.keys.reduce((a, k) => a + (main.byStatus[k] ?? 0), 0); return n ? <div key={s.label} style={{ flex: n, background: s.color }} /> : null; })}
            </div>
            <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-[11px] text-[#DDEEE4]">
              {SEGMENTS.map((s) => { const n = s.keys.reduce((a, k) => a + (main.byStatus[k] ?? 0), 0); return <span key={s.label} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />{s.label} {n}</span>; })}
            </div>
          </Link>
        ) : (
          <Empty title="No lists yet" body="Import an Excel or CSV list of businesses to start tracking." action={<Link href="/import" className="btn btn-primary mt-2">Import a list</Link>} />
        )}
        {rest.length ? (
          <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5">
            {rest.map((c) => (
              <Link key={c.id} href={`/leads?c=${c.id}`} className="card min-w-[150px] p-3">
                <div className="truncate text-[13px] font-semibold">{c.name}</div>
                <div className="text-[12px] text-muted">{c.total} leads · {(c.byStatus.registered ?? 0)} registered</div>
              </Link>
            ))}
          </div>
        ) : null}

        <div className="mt-1 flex items-baseline justify-between">
          <h2 className="font-display text-[17px] font-semibold">Needs you today</h2>
          <span className="text-[13px] text-muted">{d.due.length}</span>
        </div>
        {d.due.length === 0 ? <p className="card p-4 text-[13px] text-muted">Nothing due. Follow-ups you set when logging calls show up here.</p> : null}
        {d.due.map((l) => {
          const late = l.nextFollowUp ? daysBetween(l.nextFollowUp, d.today) : 0;
          return (
            <div key={l.id} className="card flex items-center gap-3 px-3.5 py-3">
              <span className="w-1 self-stretch rounded" style={{ background: late > 0 ? "#C2410C" : "#1D4ED8" }} />
              <Link href={`/leads/${l.id}`} className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">{l.name}</span>
                <span className="block truncate text-[12px] text-muted">{[l.location, l.area].filter(Boolean).join(" · ") || l.address}</span>
                <span className="mt-0.5 flex items-center gap-2 text-[12px] font-semibold" style={{ color: late > 0 ? "#A3340F" : "#1D4ED8" }}>
                  <StatusPill status={l.status} />{late > 0 ? `Overdue ${late} day${late === 1 ? "" : "s"}` : `Due ${niceDate(l.nextFollowUp)}`}
                </span>
              </Link>
              {l.phones ? (
                <a href={`tel:${l.phones.split(/[,/;]/)[0].replace(/[^\d+]/g, "")}`} aria-label={`Call ${l.name}`} className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-tint text-brand"><Icon name="phone" size={18} /></a>
              ) : null}
            </div>
          );
        })}

        {d.noticeDue > 0 ? (
          <Link href="/leads?filter=due" className="flex items-center gap-3 rounded-2xl border border-[#F3D9A6] bg-[#FFF6E6] p-3.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F5C26B] text-[#5A3100]"><Icon name="doc" /></span>
            <span className="flex-1"><span className="block text-[14px] font-semibold">{d.noticeDue} businesses are due a next letter</span><span className="block text-[12px] text-[#6B4A12]">Last letter sent over a week ago</span></span>
            <span className="text-[13px] font-semibold text-[#8A4B00]">Review</span>
          </Link>
        ) : null}
      </div>
    </Shell>
  );
}
