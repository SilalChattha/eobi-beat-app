"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { Icon } from "./Icon";
import { BackButton } from "./ui";
import { LETTERS, LETTER_ORDER, type LetterKey } from "@/lib/constants";
import type { PlanItem } from "@/lib/notices";
import { planAction, createBatchAction } from "@/app/notices/actions";

const TINT: Record<string, string> = { letter1: "#FFF6E6", reminder1: "#FEF0E2", final: "#FDE9DF", showcause: "#FBE3E1" };
const NOTE: Record<string, string> = {
  letter1: "", reminder1: "Cites the 1st letter no. & date", final: "Cites earlier letters · 14-day deadline", showcause: "Cites all earlier letters · 1-week reply",
};

export function BulkReview({ leadIds, initialPlan, today, nextRef, refPrefix, officeName, me, team }: {
  leadIds: number[]; initialPlan: PlanItem[]; today: string; nextRef: number; refPrefix: string; officeName: string;
  me: { hasSignature: boolean; hasPin: boolean; footerName: string; footerCell: string; showFooter: boolean };
  team: { id: number; name: string; phone: string }[];
}) {
  const [plan, setPlan] = useState(initialPlan);
  const [overrides, setOverrides] = useState<Record<number, LetterKey | "skip">>({});
  const [issueDate, setIssueDate] = useState(today);
  const [firstRef, setFirstRef] = useState(String(nextRef));
  const [officerName, setOfficerName] = useState(me.footerName);
  const [officerCell, setOfficerCell] = useState(me.footerCell);
  const [printFooter, setPrintFooter] = useState(me.showFooter);
  const [sign, setSign] = useState(me.hasSignature);
  const [pin, setPin] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  const [result, setResult] = useState<{ batchId: number; count: number; first: number; last: number } | null>(null);

  const due = plan.filter((p) => p.type);
  const skipped = plan.filter((p) => !p.type);
  const refOf = (leadId: number) => { const i = due.findIndex((d) => d.leadId === leadId); return i < 0 ? "" : String(Number(firstRef) + i); };

  const setOverride = (leadId: number, v: string) => start(async () => {
    const next = { ...overrides };
    if (v === "auto") delete next[leadId]; else next[leadId] = v as LetterKey | "skip";
    setOverrides(next);
    setPlan(await planAction(leadIds, next));
    setEditing(null);
  });

  const generate = () => start(async () => {
    setErr("");
    const r = await createBatchAction({
      leadIds, overrides, issueDate, officerName: printFooter ? officerName.trim() : "", officerCell: printFooter ? officerCell.trim() : "", sign, pin: pin || undefined,
      firstRef: Number(firstRef) !== nextRef ? Number(firstRef) : null,
    });
    if (r.error) setErr(r.error); else setResult(r as { batchId: number; count: number; first: number; last: number });
  });

  if (result) {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 px-5 py-8 lg:py-12">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-white"><Icon name="check" size={28} strokeWidth={3} /></span>
        <h1 className="font-display text-2xl font-semibold">{result.count} notices recorded</h1>
        <p className="text-[14px] text-muted">Ref. {result.first}{result.count > 1 ? ` → ${result.last}` : ""}. Each business&apos;s file now shows its letter, and a follow-up is set for the reply deadline.</p>
        <a href={`/api/notices/${result.batchId}/pdf`} target="_blank" className="btn btn-primary"><Icon name="doc" />Open print-ready PDF</a>
        <a href={`/api/notices/${result.batchId}/register`} className="btn btn-ghost"><Icon name="download" />Download dispatch register (.xlsx)</a>
        <Link href="/leads" className="btn btn-ghost">Back to leads</Link>
      </main>
    );
  }

  return (
    <main className="pb-40 lg:pb-8">
      <div className="flex items-center gap-3 px-5 pb-3 pt-4 lg:px-0">
        <BackButton href="/leads" />
        <div>
          <h1 className="font-display text-[22px] font-semibold">Generate notices</h1>
          <p className="text-[12px] text-muted">{due.length} businesses · {new Set(due.map((d) => d.type)).size} letter types{skipped.length ? ` · ${skipped.length} skipped` : ""}</p>
        </div>
      </div>
      <div className="flex flex-col gap-2.5 px-4 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-6 lg:px-0">
        <div className="flex flex-col gap-2.5 lg:sticky lg:top-4 lg:order-2">
        <div className="card grid grid-cols-2 overflow-hidden">
          <label className="flex flex-col gap-0.5 border-r border-[#EEF1ED] px-3.5 py-2.5"><span className="label">Issue date</span><input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className="bg-transparent text-[14px] font-semibold outline-none" /></label>
          <label className="flex flex-col gap-0.5 px-3.5 py-2.5"><span className="label">First ref. no.</span><input inputMode="numeric" value={firstRef} onChange={(e) => setFirstRef(e.target.value.replace(/\D/g, ""))} className="bg-transparent text-[14px] font-semibold outline-none" /><span className="text-[10px] text-muted [overflow-wrap:anywhere]">{refPrefix}{firstRef}{due.length > 1 ? ` → ${Number(firstRef) + due.length - 1}` : ""}</span></label>
        </div>
        <div className="card flex flex-col gap-2.5 p-3.5">
          <button onClick={() => setPrintFooter(!printFooter)} className="flex items-center gap-3 text-left">
            <span className="flex-1"><span className="block text-[14px] font-semibold">Area officer at the foot</span><span className="block text-[12px] text-muted">Printed as AREA OFFICER / CELL NUMBER</span></span>
            <span className={`flex h-6 w-10 shrink-0 rounded-full p-0.5 ${printFooter ? "justify-end bg-brand" : "justify-start bg-[#C9CFC8]"}`}><span className="h-5 w-5 rounded-full bg-white" /></span>
          </button>
          {printFooter ? (
            <>
              {team.length > 1 ? (
                <div className="flex flex-wrap gap-1.5">
                  {team.map((m) => <button key={m.id} onClick={() => { setOfficerName(m.name); setOfficerCell(m.phone); }} className={`chip min-h-8 text-[12px] ${officerName === m.name ? "chip-on" : ""}`}>{m.name}</button>)}
                </div>
              ) : null}
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5"><span className="label">Area officer</span><input className="input h-10" value={officerName} onChange={(e) => setOfficerName(e.target.value)} placeholder="Name" /></label>
                <label className="flex flex-col gap-0.5"><span className="label">Cell number</span><input className="input h-10" value={officerCell} onChange={(e) => setOfficerCell(e.target.value)} placeholder="03xx-xxxxxxx" /></label>
              </div>
            </>
          ) : null}
        </div>
        <p className="px-1 text-[11px] text-muted">Letterhead: {officeName}. Ref. numbers come from the shared office serial, so they never clash with a colleague&apos;s batch.</p>

        <div className="card flex flex-col gap-2 p-3.5">
          <button onClick={() => me.hasSignature && setSign(!sign)} className="flex items-center gap-3 text-left" disabled={!me.hasSignature}>
            <span className="flex-1"><span className="block text-[14px] font-semibold">Sign with my signature</span><span className="block text-[12px] text-muted">{me.hasSignature ? "Your saved signature is printed above the signatory line" : <>No signature yet. <Link href="/settings" className="text-brand">Set it up</Link> or print unsigned for hand signing.</>}</span></span>
            <span className={`flex h-6 w-10 rounded-full p-0.5 ${sign ? "justify-end bg-brand" : "justify-start bg-[#C9CFC8]"}`}><span className="h-5 w-5 rounded-full bg-white" /></span>
          </button>
          {sign && me.hasPin ? <input className="input" inputMode="numeric" type="password" placeholder="Your PIN" value={pin} onChange={(e) => setPin(e.target.value)} /> : null}
        </div>
          <div className="hidden flex-col gap-2 lg:flex">
            {err ? <p className="text-[13px] font-medium text-red-700">{err}</p> : <p className="text-[12px] text-muted">One combined PDF ({due.length} pages) + dispatch register</p>}
            <button className="btn btn-primary" disabled={pending || !due.length || !firstRef} onClick={generate}>{pending ? "Working…" : `Generate & record ${due.length} notices`}</button>
          </div>
        </div>
        <div className="flex flex-col gap-2.5 lg:order-1">
        {LETTER_ORDER.map((t) => {
          const rows = due.filter((d) => d.type === t);
          if (!rows.length) return null;
          const L = LETTERS.find((l) => l.key === t)!;
          return (
            <section key={t} className="card overflow-hidden">
              <div className="flex items-center gap-2.5 px-3.5 py-2.5" style={{ background: TINT[t] }}>
                <span className="h-7 w-2 rounded" style={{ background: L.color }} />
                <span className="flex flex-1 flex-col"><span className="text-[14px] font-semibold">{L.label}</span>{NOTE[t] ? <span className="text-[11px] text-soft">{NOTE[t]}</span> : null}</span>
                <span className="font-display text-base font-semibold">{rows.length}</span>
              </div>
              {rows.map((r) => (
                <div key={r.leadId} className="border-t border-[#F1F3F0]">
                  <button onClick={() => setEditing(editing === r.leadId ? null : r.leadId)} className="flex w-full items-center justify-between gap-2 py-2 pl-8 pr-3.5 text-left text-[13px]">
                    <span className="min-w-0 truncate">{r.name}{overrides[r.leadId] ? <span className="ml-1.5 text-[11px] font-semibold text-[#8A4B00]">changed</span> : null}</span>
                    <span className="shrink-0 text-muted">Ref {refOf(r.leadId)}</span>
                  </button>
                  {editing === r.leadId ? <OverridePicker leadId={r.leadId} onPick={setOverride} /> : null}
                </div>
              ))}
            </section>
          );
        })}

        {skipped.length ? (
          <section className="rounded-2xl border border-dashed border-[#C9CFC8] p-3">
            <div className="label mb-1">Skipped · {skipped.length}</div>
            {skipped.map((s) => (
              <div key={s.leadId}>
                <button onClick={() => setEditing(editing === s.leadId ? null : s.leadId)} className="w-full py-1 text-left text-[12px] text-soft"><b className="font-semibold">{s.name}</b> · {s.reason}</button>
                {editing === s.leadId ? <OverridePicker leadId={s.leadId} onPick={setOverride} /> : null}
              </div>
            ))}
          </section>
        ) : null}

        </div>
      </div>

      <div className="safe-bottom fixed inset-x-0 bottom-0 border-t border-line bg-white px-4 pt-3 lg:hidden">
        <div className="mx-auto flex max-w-xl flex-col gap-2">
          {err ? <p className="text-center text-[13px] font-medium text-red-700">{err}</p> : <p className="text-center text-[12px] text-muted">One combined PDF ({due.length} pages) + dispatch register</p>}
          <button className="btn btn-primary" disabled={pending || !due.length || !firstRef} onClick={generate}>{pending ? "Working…" : `Generate & record ${due.length} notices`}</button>
        </div>
      </div>
    </main>
  );
}

function OverridePicker({ leadId, onPick }: { leadId: number; onPick: (id: number, v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5 px-3.5 pb-2.5 pl-8">
      <button className="chip min-h-8 text-[12px]" onClick={() => onPick(leadId, "auto")}>Automatic</button>
      {LETTERS.map((l) => <button key={l.key} className="chip min-h-8 text-[12px]" onClick={() => onPick(leadId, l.key)}>{l.short}</button>)}
      <button className="chip min-h-8 text-[12px]" onClick={() => onPick(leadId, "skip")}>Skip</button>
    </div>
  );
}
