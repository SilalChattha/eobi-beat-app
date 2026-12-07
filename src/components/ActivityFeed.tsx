import Link from "next/link";
import { Avatar } from "./ui";
import type { FeedItem } from "@/lib/server";

/** How each kind reads in the feed, with a colour so visits, calls and letters are easy to tell apart. */
const KIND: Record<string, { label: string; bg: string; fg: string }> = {
  visit: { label: "We visited", bg: "#DCF5E5", fg: "#0B6B34" },
  visit_in: { label: "They visited us", bg: "#D9F2EF", fg: "#0F5E58" },
  call_out: { label: "Called", bg: "#E3ECFA", fg: "#1D4ED8" },
  call_in: { label: "They called", bg: "#E3ECFA", fg: "#1D4ED8" },
  whatsapp: { label: "WhatsApp", bg: "#E5F6EA", fg: "#166534" },
  notice: { label: "Letter", bg: "#FFF1D6", fg: "#7A4300" },
  note: { label: "Note", bg: "#EEF1ED", fg: "#3F4943" },
  info: { label: "Info received", bg: "#E0F2FE", fg: "#075985" },
  resolved: { label: "Resolved", bg: "#EEF1ED", fg: "#3F4943" },
  reopened: { label: "Reopened", bg: "#EEF1ED", fg: "#3F4943" },
};

const TZ = "Asia/Karachi";
const dayKey = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(iso));
const timeOf = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso)).replace(" ", " ");
function dayLabel(key: string, today: string) {
  const diff = Math.round((Date.parse(today) - Date.parse(key)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return new Intl.DateTimeFormat("en-GB", { weekday: diff < 7 ? "long" : undefined, day: "numeric", month: "short", year: diff > 300 ? "numeric" : undefined, timeZone: "UTC" }).format(new Date(key));
}

function detail(a: FeedItem) {
  if (a.kind === "notice") return a.outcome; // the letter's name, e.g. "2nd Notice"
  const bits = a.categories.length ? a.categories.map((c) => c.replace(/^Spoke to (\w)/, (_, x: string) => x.toUpperCase())) : a.outcome ? [a.outcome] : [];
  return bits.join(" · ");
}

function Row({ a, meId, today }: { a: FeedItem; meId: number; today?: string }) {
  const k = KIND[a.kind] ?? { label: a.kind, bg: "#EEF1ED", fg: "#3F4943" };
  const d = detail(a);
  const note = a.kind === "notice" ? "" : a.note;
  return (
    <Link href={`/leads/${a.leadId}`} className="flex gap-3 border-b border-[#F1F3F0] px-4 py-3 last:border-0 hover:bg-[#FAFBF9]">
      <Avatar name={a.userName ?? "?"} color={a.userColor ?? "#5B675F"} size={30} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{a.leadName}</span>
          <span className="shrink-0 text-[11px] text-muted">{today && dayKey(a.at) !== today ? `${dayLabel(dayKey(a.at), today)}, ` : ""}{timeOf(a.at)}</span>
        </span>
        <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px]">
          <span className="rounded-md px-1.5 py-px text-[11px] font-semibold" style={{ background: k.bg, color: k.fg }}>{k.label}</span>
          <span className="text-muted">{a.userId === meId ? "you" : (a.userName ?? "Someone").split(" ")[0]}</span>
          {d ? <span className="min-w-0 truncate text-soft">· {d}</span> : null}
        </span>
        {note ? <span className="mt-0.5 block truncate text-[12px] text-soft">“{note}”</span> : null}
        {a.kind === "notice" && a.note ? <span className="mt-0.5 block truncate text-[12px] text-muted">{a.note}</span> : null}
      </span>
    </Link>
  );
}

/** Activity rows grouped under Today / Yesterday / date headings (Pakistan time). */
export function ActivityFeed({ items, meId, today, grouped = true }: { items: FeedItem[]; meId: number; today: string; grouped?: boolean }) {
  if (!grouped) return <>{items.map((a) => <Row key={a.id} a={a} meId={meId} today={today} />)}</>;
  const groups: { key: string; items: FeedItem[] }[] = [];
  for (const a of items) {
    const key = dayKey(a.at);
    if (groups.at(-1)?.key !== key) groups.push({ key, items: [] });
    groups.at(-1)!.items.push(a);
  }
  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => (
        <section key={g.key} className="card overflow-hidden">
          <div className="flex items-baseline justify-between border-b border-line bg-[#FAFBF9] px-4 py-2">
            <span className="text-[13px] font-semibold">{dayLabel(g.key, today)}</span>
            <span className="text-[12px] text-muted">{g.items.length}</span>
          </div>
          {g.items.map((a) => <Row key={a.id} a={a} meId={meId} />)}
        </section>
      ))}
    </div>
  );
}
