import { requireMe } from "@/lib/session";
import { todayData, myBeats, recentActivity } from "@/lib/server";
import { foundCount } from "@/lib/eobi";
import { Shell } from "@/components/AppShell";
import { Live } from "@/components/Live";
import { TodayView, type TodayModel } from "@/components/TodayView";
import { greeting, longDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function Today({ searchParams }: { searchParams: Promise<{ due?: string }> }) {
  const me = await requireMe();
  const tab = (await searchParams).due ?? "";
  const [d, beats, recent, cbaFound] = await Promise.all([todayData(me), myBeats(me), recentActivity(me, { limit: 5 }), foundCount(me).catch(() => 0)]);
  const m: TodayModel = {
    me: { id: me.id, name: me.name, color: me.color },
    today: d.today, greeting: greeting(), longDate: longDate(), beats: beats.map((b) => b.name),
    week: d.week,
    due: d.due.map((l) => ({ id: l.id, name: l.name, location: l.location, area: l.area, address: l.address, status: l.status, nextFollowUp: l.nextFollowUp,
      phones: l.phones, contactPerson: l.contactPerson, followUpNote: l.followUpNote, touch: l.touch, lastKind: l.lastKind, lastAt: l.lastAt ? String(l.lastAt) : null })),
    noticeDue: d.noticeDue, cbaFound,
    unseen: d.unseen, unseenSummary: d.unseenSummary.map((s) => ({ name: s.name, n: s.n })),
    mentions: d.mentions.map((x) => ({ id: x.id, leadId: x.leadId, leadName: x.leadName, by: x.by, note: x.note })),
    starred: d.starred.map((l) => ({ id: l.id, name: l.name, status: l.status, where: [l.location, l.area].filter(Boolean).join(" · ") || l.address })),
    lists: d.campaigns.map((c) => ({ id: c.id, name: c.name, total: c.total, byStatus: c.byStatus })),
    recent,
  };
  return (
    <Shell>
      <Live />
      <div className="mx-auto w-full max-w-2xl"><TodayView m={m} initialTab={tab} /></div>
    </Shell>
  );
}
