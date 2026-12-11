import Link from "next/link";
import { ActivityFeed } from "@/components/ActivityFeed";
import { requireMe } from "@/lib/session";
import { todayData, myBeats, recentActivity } from "@/lib/server";
import { Shell } from "@/components/AppShell";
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
  { label: "Show Cause", keys: ["showcause", "escalate"], color: "#F08A6E" },
  { label: "Registered", keys: ["reg_in_progress", "registered"], color: "#8FE0B0" },
];

function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Asia/Karachi" }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** "Needs you today" tabs: how we've been in touch with the business. */
const TOUCH_TABS = [
  { k: "", label: "All" },
  { k: "person", label: "In person" },
  { k: "call", label: "Called" },
  { k: "whatsapp", label: "WhatsApp only" },
] as const;
const LAST_WORD: Record<string, string> = { visit: "Visited", visit_in: "Came to office", call_out: "Called", call_in: "They called", whatsapp: "WhatsApp", info: "Info received" };
function lastContact(kind: string | null, at: string | null, today: string) {
  if (!kind || !at) return "";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date(at));
  const n = daysBetween(day, today);
  return `${LAST_WORD[kind] ?? "Contacted"} ${n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`}`;
}

export default async function Today({ searchParams }: { searchParams: Promise<{ due?: string }> }) {
  const me = await requireMe();
  const want = (await searchParams).due ?? "";
  const touch = TOUCH_TABS.some((t) => t.k && t.k === want) ? want : "";
  const [d, beats, recent] = await Promise.all([todayData(me), myBeats(me), recentActivity(me, { limit: 6 })]);
  const longDate = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Karachi" }).format(new Date());
  const [main, ...rest] = d.campaigns;
  const dueShown = touch ? d.due.filter((l) => l.touch === touch) : d.due;
  const sinceCard = d.unseen > 0 ? (
    <Link href="/leads?filter=unseen" className="flex items-center gap-3 rounded-[14px] border border-[#A7D8D2] bg-[#E3F3F1] p-3">
      <span className="flex-1">
        <span className="block text-[14px] font-semibold text-[#0B4F4A]">Since you last looked</span>
        <span className="block text-[12px] text-[#255E58]">{d.unseenSummary.length ? d.unseenSummary.map((s) => `${s.name.split(" ")[0]} updated ${s.n} business${s.n === 1 ? "" : "es"}`).join(" · ") : `${d.unseen} businesses have new activity`}</span>
      </span>
      <span className="text-[13px] font-semibold text-[#0F766E]">Review</span>
    </Link>
  ) : null;
  const mentionCards = d.mentions.map((m) => (
    <Link key={m.id} href={`/leads/${m.leadId}`} className="card flex gap-3 p-3">
      <span className="mt-0.5 font-display text-lg font-bold text-[#6D28D9]">@</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px]"><b>{m.by ?? "Someone"}</b> mentioned you on <b>{m.leadName}</b></span>
        <span className="block truncate text-[12px] text-muted">{m.note}</span>
      </span>
    </Link>
  ));
  const letterCard = d.noticeDue > 0 ? (
    <Link href="/leads?filter=due" className="flex items-center gap-3 rounded-2xl border border-[#F3D9A6] bg-[#FFF6E6] p-3.5">
      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F5C26B] text-[#5A3100]"><Icon name="doc" /></span>
      <span className="flex-1"><span className="block text-[14px] font-semibold">{d.noticeDue} businesses are due a next letter</span><span className="block text-[12px] text-[#6B4A12]">Last letter sent over a week ago</span></span>
      <span className="text-[13px] font-semibold text-[#8A4B00]">Review</span>
    </Link>
  ) : null;
  const starredCard = d.starred.length ? (
    <div className="card overflow-hidden">
      <div className="flex items-center justify-between px-4 pb-1 pt-3">
        <span className="flex items-center gap-1.5 text-[14px] font-semibold"><Icon name="star" size={16} strokeWidth={2.4} className="fill-[#F59E0B] text-[#D97706]" />Starred</span>
        <Link href="/leads?filter=starred" className="text-[12px] font-semibold text-brand">See all</Link>
      </div>
      {d.starred.map((l) => (
        <Link key={l.id} href={`/leads/${l.id}`} className="flex items-center gap-3 border-t border-[#F1F3F0] px-4 py-2.5 first-of-type:border-t-0 hover:bg-[#FAFBF9]">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold">{l.name}</span>
            <span className="block truncate text-[12px] text-muted">{[l.location, l.area].filter(Boolean).join(" · ") || l.address}</span>
          </span>
          <StatusPill status={l.status} />
        </Link>
      ))}
    </div>
  ) : null;
  const progressCard = (c: (typeof d.campaigns)[number], big: boolean) => (
    <Link key={c.id} href={`/leads?c=${c.id}`} className={big ? "flex flex-col gap-2.5 rounded-[20px] bg-brand p-4 text-white lg:p-6" : "card flex flex-col gap-2 p-4"}>
      <div className={`flex items-baseline justify-between text-[13px] ${big ? "text-[#CDE5D7]" : "text-muted"}`}><span className={`truncate font-medium ${big ? "" : "text-ink"}`}>{c.name}</span><span className="shrink-0 pl-2">{c.total} leads</span></div>
      <div className="flex items-baseline gap-2">
        <span className={`font-display font-semibold leading-none ${big ? "text-[40px] lg:text-[48px]" : "text-[26px]"}`}>{c.total - (c.byStatus.not_visited ?? 0) - (c.byStatus.needs_verification ?? 0)}</span>
        <span className={`text-[14px] ${big ? "text-[#CDE5D7]" : "text-muted"}`}>worked so far</span>
      </div>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded bg-[#E4E8E3]">
        {SEGMENTS.map((s) => { const n = s.keys.reduce((a, k) => a + (c.byStatus[k] ?? 0), 0); return n ? <div key={s.label} style={{ flex: n, background: s.color }} /> : null; })}
      </div>
      {big ? (
        <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-[11px] text-[#DDEEE4] lg:text-[12px]">
          {SEGMENTS.map((s) => { const n = s.keys.reduce((a, k) => a + (c.byStatus[k] ?? 0), 0); return <span key={s.label} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />{s.label} {n}</span>; })}
        </div>
      ) : null}
    </Link>
  );

  return (
    <Shell>
      <Live />
      <header className="flex flex-col gap-3 px-5 pt-5 lg:flex-row lg:items-end lg:justify-between lg:px-0 lg:pt-4">
        <div className="flex items-center justify-between lg:block">
          <div>
            <div className="text-[12px] font-medium text-muted">{longDate}</div>
            <h1 className="font-display text-2xl font-semibold lg:text-[30px]">{greeting()}, {me.name.split(" ")[0]}</h1>
            <div className="mt-1 hidden items-center gap-2 lg:flex">
              {beats.map((b) => <span key={b.id} className="rounded-full bg-brand-tint px-2.5 py-1 text-[12px] font-semibold text-brand">{b.name}</span>)}
              <SyncBadge />
            </div>
          </div>
          <Link href="/more" aria-label="Account" className="lg:hidden"><Avatar name={me.name} color={me.color} size={44} /></Link>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:hidden">
          {beats.map((b) => <span key={b.id} className="rounded-full bg-brand-tint px-2.5 py-1 text-[12px] font-semibold text-brand">{b.name}</span>)}
          <SyncBadge />
        </div>
        <form action="/leads" className="flex h-12 items-center gap-2.5 rounded-[14px] border border-edge bg-white px-3.5 lg:w-[380px]">
          <Icon name="search" size={18} className="text-muted" />
          <input name="q" placeholder="Search business, phone or ref no." className="flex-1 bg-transparent text-[15px] outline-none" />
        </form>
      </header>

      <div className="flex flex-col gap-3 px-5 pt-4 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-6 lg:px-0 lg:pt-6">
        {/* phone: team updates first; desktop: they move to the right column */}
        <div className="flex flex-col gap-3 lg:hidden">{sinceCard}{mentionCards}</div>

        <div className="flex flex-col gap-3">
          {/* plan the day's visits */}
          <form action="/plan" className="flex items-center gap-3 rounded-2xl border border-[#BEE8CC] bg-[#F4FBF6] p-3.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-white"><Icon name="pin" size={19} /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold">Plan my visits</span>
              <span className="flex items-center gap-1.5 text-[12px] text-soft">
                <input name="n" type="number" inputMode="numeric" min={1} max={60} defaultValue={10} aria-label="Number of visits" className="h-8 w-14 rounded-lg border border-edge bg-white text-center text-[14px] font-semibold text-ink" />
                visits, close together
              </span>
            </span>
            <button className="btn btn-primary min-h-10 shrink-0 px-4 text-[14px]">Plan</button>
          </form>
          <Link href="/directory" className="flex items-center gap-3 rounded-2xl border border-edge bg-white p-3.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-tint text-brand"><Icon name="shield" size={19} /></span>
            <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold">Is it registered?</span><span className="block text-[12px] text-muted">Check a business you've just met</span></span>
            <Icon name="chevron" size={16} className="-rotate-90 text-muted" />
          </Link>
          {main ? progressCard(main, true) : (
            <Empty title="No lists yet" body="Import an Excel or CSV list of businesses to start tracking." action={<Link href="/import" className="btn btn-primary mt-2">Import a list</Link>} />
          )}
          {rest.length ? (
            <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 lg:mx-0 lg:grid lg:grid-cols-2 lg:gap-3 lg:overflow-visible lg:px-0 xl:grid-cols-3">
              {rest.map((c) => <div key={c.id} className="min-w-[170px] lg:min-w-0">{progressCard(c, false)}</div>)}
            </div>
          ) : null}

          <div className="mt-1 flex items-baseline justify-between lg:mt-3">
            <h2 className="font-display text-[17px] font-semibold lg:text-[19px]">Needs you today</h2>
            <span className="text-[13px] text-muted">{d.due.length}</span>
          </div>
          {d.due.length ? (
            <div role="tablist" aria-label="How you were in touch" className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 lg:mx-0 lg:px-0">
              {TOUCH_TABS.map((t) => {
                const n = t.k ? d.due.filter((l) => l.touch === t.k).length : d.due.length;
                const on = touch === t.k;
                return (
                  <Link key={t.k} href={t.k ? `/?due=${t.k}` : "/"} replace scroll={false} role="tab" aria-selected={on}
                    className={`chip shrink-0 ${on ? "chip-on" : ""} ${!n && !on ? "opacity-50" : ""}`}>{t.label} · {n}</Link>
                );
              })}
            </div>
          ) : null}
          {d.due.length === 0 ? <p className="card p-4 text-[13px] text-muted">Nothing due. Follow-ups for businesses you&apos;ve called, visited or messaged show up here.</p>
            : !dueShown.length ? <p className="card p-4 text-[13px] text-muted">Nothing due in this group.</p> : null}
          <div className="flex flex-col gap-3 lg:card lg:gap-0 lg:overflow-hidden">
            {dueShown.map((l) => {
              const late = l.nextFollowUp ? daysBetween(l.nextFollowUp, d.today) : 0;
              return (
                <div key={l.id} className="card flex items-center gap-3 px-3.5 py-3 lg:rounded-none lg:border-0 lg:border-b lg:border-line lg:px-4 lg:last:border-0">
                  <span className="w-1 self-stretch rounded" style={{ background: late > 0 ? "#C2410C" : "#1D4ED8" }} />
                  <Link href={`/leads/${l.id}`} className="min-w-0 flex-1 lg:grid lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] lg:items-center lg:gap-4">
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-semibold hover:underline">{l.name}</span>
                      <span className="block truncate text-[12px] text-muted">{[l.location, l.area].filter(Boolean).join(" · ") || l.address}</span>
                    </span>
                    <span className="hidden truncate text-[13px] text-soft lg:block">{l.contactPerson || "—"}{l.phones ? ` · ${l.phones}` : ""}</span>
                    <span className="mt-0.5 flex items-center gap-2 text-[12px] font-semibold lg:mt-0" style={{ color: late > 0 ? "#A3340F" : "#1D4ED8" }}>
                      <StatusPill status={l.status} />{late > 0 ? `Overdue ${late} day${late === 1 ? "" : "s"}` : `Due ${niceDate(l.nextFollowUp)}`}
                    </span>
                    {l.lastKind ? <span className="mt-0.5 block truncate text-[12px] text-muted lg:col-span-3 lg:mt-0">{lastContact(l.lastKind, l.lastAt, d.today)}{l.followUpNote ? ` · ${l.followUpNote}` : ""}</span> : null}
                  </Link>
                  {l.phones ? (
                    <a href={`tel:${l.phones.split(/[,/;]/)[0].replace(/[^\d+]/g, "")}`} aria-label={`Call ${l.name}`} className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-tint text-brand lg:h-9 lg:w-9"><Icon name="phone" size={18} /></a>
                  ) : null}
                </div>
              );
            })}
          </div>
          {recent.length ? (
            <>
              <div className="mt-1 flex items-baseline justify-between lg:mt-3">
                <h2 className="font-display text-[17px] font-semibold lg:text-[19px]">Recent activity</h2>
                <Link href="/activity" className="text-[13px] font-semibold text-brand">See all</Link>
              </div>
              <div className="card overflow-hidden">
                <ActivityFeed items={recent} meId={me.id} today={d.today} grouped={false} />
                <Link href="/activity?k=visits" className="flex min-h-11 items-center justify-center border-t border-line text-[13px] font-semibold text-brand">See all visits</Link>
              </div>
            </>
          ) : null}
          <div className="flex flex-col gap-3 lg:hidden">{letterCard}{starredCard}</div>
        </div>

        <aside className="hidden flex-col gap-3 lg:sticky lg:top-4 lg:flex">
          {sinceCard}
          {mentionCards}
          {letterCard}
          {starredCard}
          {!sinceCard && !d.mentions.length && !letterCard && !starredCard ? <p className="card p-4 text-[13px] text-muted">No team updates or letters due right now.</p> : null}
          <div className="card flex flex-col gap-1 p-4">
            <span className="label">Quick actions</span>
            <Link href="/leads?filter=due" className="flex h-10 items-center gap-2.5 rounded-lg px-1 text-[14px] font-medium hover:bg-paper"><Icon name="doc" size={18} className="text-brand" />Generate letters</Link>
            <Link href="/leads/new" className="flex h-10 items-center gap-2.5 rounded-lg px-1 text-[14px] font-medium hover:bg-paper"><Icon name="plus" size={18} className="text-brand" />Add a business</Link>
            <Link href="/import" className="flex h-10 items-center gap-2.5 rounded-lg px-1 text-[14px] font-medium hover:bg-paper"><Icon name="upload" size={18} className="text-brand" />Import a list</Link>
          </div>
        </aside>
      </div>
    </Shell>
  );
}
