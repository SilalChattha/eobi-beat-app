"use client";
import { useState, useTransition } from "react";
import { ACTIVITY_KINDS, CATEGORY_GROUPS, statusOf, suggestStatus } from "@/lib/constants";
import { Icon } from "./Icon";
import { useBackClose } from "./useBackClose";
import { addDays } from "@/lib/dates";
import { logActivityAction } from "@/app/actions";
import { newClientId, queueLog } from "@/lib/outbox";

const FOLLOWS = [
  { label: "None", days: null },
  { label: "Tomorrow", days: 1 },
  { label: "3 days", days: 3 },
  { label: "Next week", days: 7 },
];

/** The 5-second update: type, outcome, note, follow-up, suggested status. */
export function QuickLog({ lead, today, initialKind, onClose }: { lead: { id: number; name: string; status: string; ips?: number | null }; today: string; initialKind: string; onClose: () => void }) {
  useBackClose(onClose);
  const [kind, setKind] = useState(initialKind);
  const [cats, setCats] = useState<string[]>([]);
  const toggleCat = (c: string) => setCats((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]));
  const [note, setNote] = useState("");
  const [ips, setIps] = useState("");
  const [follow, setFollow] = useState<number | null | "pick">(3);
  const [pickDate, setPickDate] = useState(addDays(today, 3));
  const [applyStatus, setApplyStatus] = useState(true);
  const [pending, start] = useTransition();
  const [done, setDone] = useState("");

  const suggested = suggestStatus(cats);
  const showSuggest = suggested && suggested !== lead.status;
  const title = kind === "call_out" ? "How did the call go?" : kind === "visit" ? "Log a visit" : "Log an update";

  const save = () => start(async () => {
    const followUp = follow === "pick" ? pickDate : follow === null ? null : addDays(today, follow);
    const input = {
      leadId: lead.id, kind, categories: cats, note: note.trim(), followUp,
      insuredPersons: ips.trim() ? Math.max(0, Math.round(Number(ips))) : undefined,
      status: showSuggest && applyStatus ? suggested : null, clientId: newClientId(), at: new Date().toISOString(),
    };
    if (!navigator.onLine) {
      await queueLog(input);
      setDone("Saved on this phone. It will sync when you're back online.");
      setTimeout(onClose, 1200);
      return;
    }
    try {
      await logActivityAction(input);
      onClose();
    } catch {
      await queueLog(input);
      setDone("Network problem: saved on this phone and will sync later.");
      setTimeout(onClose, 1400);
    }
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <button className="absolute inset-0 bg-[rgba(15,26,20,0.38)]" aria-label="Close" onClick={onClose} />
      <div className="sheet-enter safe-bottom relative flex max-h-[92dvh] w-full max-w-xl flex-col gap-3.5 overflow-y-auto rounded-t-3xl bg-white px-5 pt-2 shadow-[0_-8px_30px_rgba(0,0,0,0.12)] lg:max-w-lg lg:rounded-3xl lg:px-6 lg:pb-4 lg:pt-5">
        <span className="mx-auto h-[5px] w-10 rounded bg-[#D3D8D2] lg:hidden" />
        <div>
          <div className="font-display text-xl font-semibold">{title}</div>
          <div className="text-[13px] text-muted">{lead.name}</div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {ACTIVITY_KINDS.map((k) => (
            <button key={k.key} onClick={() => setKind(k.key)} className={`min-h-10 min-w-fit grow basis-0 rounded-[10px] border px-2.5 py-1 text-[13px] font-semibold leading-tight ${kind === k.key ? "border-brand bg-brand text-white" : "border-edge bg-white text-soft"}`}>{k.label}</button>
          ))}
        </div>
        <div className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <span className="label">Categories · pick all that apply</span>
            {cats.length ? <button onClick={() => setCats([])} className="text-[12px] font-semibold text-muted">Clear {cats.length}</button> : null}
          </div>
          {CATEGORY_GROUPS.map((g) => (
            <div key={g.key} className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-muted">{g.label}</span>
              <div className="flex flex-wrap gap-1.5">
                {g.items.map((c) => {
                  const on = cats.includes(c);
                  const planB = c === "Plan B";
                  return (
                    <button key={c} onClick={() => toggleCat(c)} aria-pressed={on}
                      className={`inline-flex min-h-9 items-center gap-1 rounded-full border px-3 py-1 text-[13px] font-medium leading-tight transition-colors ${
                        on ? (planB ? "border-[#7C3AED] bg-[#7C3AED] text-white" : "border-brand bg-brand text-white")
                           : (planB ? "border-[#C4B5FD] bg-[#F5F3FF] text-[#5B21B6]" : "border-edge bg-white text-soft")}`}>
                      {on ? <Icon name="check" size={14} strokeWidth={3} /> : null}{c}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <label className="flex items-center gap-3">
          <span className="label shrink-0">IPs counted</span>
          <input className="input w-28" type="number" inputMode="numeric" min={0} value={ips} onChange={(e) => setIps(e.target.value)} placeholder={lead.ips != null ? String(lead.ips) : "e.g. 12"} />
          <span className="text-[12px] text-muted">{lead.ips != null ? `Now ${lead.ips}` : "Optional"}</span>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="label">Note</span>
          <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Who you spoke to, staff count, what they promised… @mention a colleague" />
        </label>
        <div className="flex flex-col gap-2">
          <span className="label">Follow up</span>
          <div className="flex flex-wrap gap-1.5">
            {FOLLOWS.map((f) => (
              <button key={f.label} onClick={() => setFollow(f.days)} className={`min-h-10 min-w-fit grow basis-0 rounded-[10px] border px-2.5 py-1 text-[13px] font-semibold leading-tight ${follow === f.days ? "border-brand bg-brand text-white" : "border-edge bg-white text-soft"}`}>{f.label}</button>
            ))}
            <button onClick={() => setFollow("pick")} className={`min-h-10 min-w-fit grow basis-0 rounded-[10px] border px-2.5 py-1 text-[13px] font-semibold leading-tight ${follow === "pick" ? "border-brand bg-brand text-white" : "border-edge bg-white text-soft"}`}>Date</button>
          </div>
          {follow === "pick" ? <input type="date" className="input" value={pickDate} min={today} onChange={(e) => setPickDate(e.target.value)} /> : null}
        </div>
        {showSuggest ? (
          <button onClick={() => setApplyStatus(!applyStatus)} className="flex items-center gap-2.5 rounded-xl border border-dashed border-[#9CC7AE] bg-brand-wash px-3 py-2.5 text-left">
            <span className="flex-1 text-[13px]">Move status to <b className="font-semibold">{statusOf(suggested).label}</b></span>
            <span className={`flex h-6 w-10 rounded-full p-0.5 ${applyStatus ? "justify-end bg-brand" : "justify-start bg-[#C9CFC8]"}`}><span className="h-5 w-5 rounded-full bg-white" /></span>
          </button>
        ) : null}
        {done ? <p className="text-[13px] font-medium text-amber-800">{done}</p> : null}
        <button className="btn btn-primary mb-2" disabled={pending || (!cats.length && !note.trim() && !ips.trim())} onClick={save}>{pending ? "Saving…" : "Save update"}</button>
      </div>
    </div>
  );
}
