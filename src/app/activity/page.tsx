import Link from "next/link";
import { requireMe } from "@/lib/session";
import { recentActivity } from "@/lib/server";
import { Shell } from "@/components/AppShell";
import { PageHeader, Empty } from "@/components/ui";
import { ActivityFeed } from "@/components/ActivityFeed";
import { todayPK } from "@/lib/dates";

export const dynamic = "force-dynamic";

const FILTERS = [
  { k: "", label: "Everything" },
  { k: "visits", label: "Visits" },
  { k: "calls", label: "Calls & WhatsApp" },
  { k: "notices", label: "Letters" },
  { k: "notes", label: "Notes" },
];

/** Everything the team did lately, newest first: who visited or called which business, letters sent, notes. */
export default async function Activity({ searchParams }: { searchParams: Promise<{ k?: string; who?: string; n?: string }> }) {
  const me = await requireMe();
  const sp = await searchParams;
  const k = FILTERS.some((f) => f.k === sp.k) ? sp.k ?? "" : "";
  const mine = sp.who === "me";
  const n = Math.min(Math.max(Number(sp.n) || 60, 20), 500);
  const items = await recentActivity(me, { kind: k || undefined, mine, limit: n });
  const href = (p: { k?: string; who?: string; n?: number }) => {
    const q = new URLSearchParams();
    const kk = p.k ?? k, ww = p.who ?? (mine ? "me" : ""), nn = p.n ?? 0;
    if (kk) q.set("k", kk); if (ww) q.set("who", ww); if (nn) q.set("n", String(nn));
    const s = q.toString(); return s ? `/activity?${s}` : "/activity";
  };
  return (
    <Shell width="narrow">
      <PageHeader title="Recent activity" sub="Visits, calls, letters and notes across your beats" back="/" />
      <div className="flex flex-col gap-3 px-4 pb-24 lg:px-0">
        <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 lg:mx-0 lg:px-0">
          {FILTERS.map((f) => <Link key={f.k} href={href({ k: f.k })} replace className={`chip shrink-0 ${k === f.k ? "chip-on" : ""}`}>{f.label}</Link>)}
        </div>
        <div role="radiogroup" aria-label="Whose activity" className="flex w-max rounded-lg bg-[#E9ECE8] p-0.5">
          {([["", "Everyone"], ["me", "Only me"]] as const).map(([w, l]) => (
            <Link key={w} href={href({ who: w })} replace role="radio" aria-checked={(w === "me") === mine}
              className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${(w === "me") === mine ? "bg-white text-ink shadow-sm" : "text-soft"}`}>{l}</Link>
          ))}
        </div>
        {items.length ? <ActivityFeed items={items} meId={me.id} today={todayPK()} /> : <Empty title="Nothing yet" body="Visits, calls and letters you and your team log will show here." />}
        {items.length >= n && n < 500 ? <Link href={href({ n: n + 60 })} replace scroll={false} className="btn btn-ghost min-h-11">Show more</Link> : null}
      </div>
    </Shell>
  );
}
