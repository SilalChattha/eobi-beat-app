"use client";
import { useState, useTransition } from "react";
import { pdfView } from "@/lib/pdfLink";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { canGoBack } from "./NavDepth";
import { Icon } from "./Icon";
import { DispatchList } from "./DispatchList";
import { BackButton } from "./ui";
import { LETTERS, LETTER_ORDER, type LetterKey } from "@/lib/constants";
import type { PlanItem } from "@/lib/notices";
import { planAction, createBatchAction } from "@/app/notices/actions";
import { addDays, dmy } from "@/lib/dates";

const TINT: Record<string, string> = { letter1: "#FFF6E6", reminder1: "#FEF0E2", final: "#FDE9DF", showcause: "#FBE3E1" };
const NOTE: Record<string, string> = {
  letter1: "", reminder1: "Cites the 1st Notice no. & date", final: "Cites earlier notices · 14-day deadline", showcause: "Cites all earlier notices · 1-week reply",
};

export function BulkReview({ leadIds, initialPlan, today, nextRef, lastUsed = 0, refPrefix, officeName, me, team }: {
  leadIds: number[]; initialPlan: PlanItem[]; today: string; nextRef: number; lastUsed?: number; refPrefix: string; officeName: string;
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
  const router = useRouter();
  const [err, setErr] = useState("");
  const [result, setResult] = useState<{ batchId: number; count: number; first: number; last: number; recorded?: boolean; ids?: number[] } | null>(null);
  const [recordOnly, setRecordOnly] = useState(false);
  const [refs, setRefs] = useState<Record<number, string>>({});
  const dateOpts = [
    { label: "Today", value: today },
    { label: "Yesterday", value: addDays(today, -1) },
    { label: "A week ago", value: addDays(today, -7) },
  ];

  const due = plan.filter((p) => p.type);
  const skipped = plan.filter((p) => !p.type);
  const refOf = (leadId: number) => { const i = due.findIndex((d) => d.leadId === leadId); return i < 0 ? "" : String(Number(firstRef) + i); };
  /** Record-only: type the first ref and the rest fill in as a series (each one can still be edited). */
  const fillSeries = (start: string) => {
    const n = Number(start);
    if (!start || !n) return;
    const next: Record<number, string> = {};
    due.forEach((d, i) => { next[d.leadId] = String(n + i); });
    setRefs(next);
  };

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
      recordOnly, refs: recordOnly ? refs : undefined,
    });
    if (r.error) setErr(r.error); else setResult(r as { batchId: number; count: number; first: number; last: number; recorded?: boolean; ids?: number[] });
  });

  if (result) {
    // where to go next: the business itself when one was issued from its page, else back to the list it came from
    const single = due.length === 1 ? due[0] : null;
    const goBack = () => { if (canGoBack()) router.back(); else router.push(single ? `/leads/${single.leadId}` : "/leads"); };
    const sendNow = () => {
      try { sessionStorage.setItem("beat-open-send", JSON.stringify({ id: single!.leadId, at: Date.now() })); } catch { /* private mode */ }
      goBack();
    };
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 px-5 py-8 lg:py-12">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-white"><Icon name="check" size={28} strokeWidth={3} /></span>
        <h1 className="font-display text-2xl font-semibold">{result.count} {result.recorded ? `letter${result.count === 1 ? "" : "s"} recorded as sent on ${dmy(issueDate)}` : `notice${result.count === 1 ? "" : "s"} issued`}</h1>
        {result.recorded ? (
          <>
            <p className="text-[14px] text-muted">Each business now shows the letter in its history, the next letter due is worked out from it, and a follow-up is set. New notices will continue after these ref. nos.</p>
            {result.ids?.length ? <DispatchList ids={result.ids} label="Dispatch list of these letters" className="btn btn-ghost gap-1.5" /> : null}
          </>
        ) : (
          <>
            <p className="text-[14px] text-muted">{single ? <><b className="text-ink">{single.name}</b> · </> : null}Ref. {result.first}{result.count > 1 ? ` → ${result.last}` : ""}. {single ? "The business's" : "Each business's"} file now shows the letter, and a follow-up is set for the reply deadline.</p>
            {single ? <button onClick={sendNow} className="btn min-h-12 gap-2 bg-[#25D366] text-[#073B1F]"><Icon name="whatsapp" size={19} />Send it on WhatsApp</button> : null}
            <Link href={pdfView(`/api/notices/${result.batchId}/pdf`, single ? `EOBI notice ${result.first} - ${single.name}` : `Notices ${result.first}-${result.last}`, single ? `/leads/${single.leadId}` : "/notices")} className={`btn ${single ? "btn-ghost" : "btn-primary"}`}><Icon name="doc" />{single ? "Open PDF to print" : "Open print-ready PDF"}</Link>
            <div className="grid grid-cols-2 gap-2">
              <Link href={pdfView(`/api/notices/${result.batchId}/register?format=pdf`, `Dispatch register ${result.first}-${result.last}`, single ? `/leads/${single.leadId}` : "/notices")} className="btn btn-ghost gap-1.5"><Icon name="list" size={16} />Dispatch list</Link>
              <a href={`/api/notices/${result.batchId}/register`} className="btn btn-ghost gap-1.5"><Icon name="download" size={16} />Register (.xlsx)</a>
            </div>
          </>
        )}
        <button onClick={goBack} className={`btn ${result.recorded ? "btn-primary" : "btn-ghost"} gap-1.5`}><Icon name="chevron" size={16} className="rotate-90" />{single ? `Back to ${single.name.length > 28 ? single.name.slice(0, 28) + "…" : single.name}` : "Back to the list"}</button>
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
        <div className="card overflow-hidden">
          <div className="flex flex-col gap-1.5 px-3.5 py-2.5">
            <label className="flex flex-col gap-0.5"><span className="label">{recordOnly ? "Date they were sent" : "Issue date"}</span>
              <input type="date" value={issueDate} max={today} onChange={(e) => e.target.value && setIssueDate(e.target.value)} className="bg-transparent text-[15px] font-semibold outline-none" />
            </label>
            <div className="flex flex-wrap gap-1">
              {dateOpts.map((o) => <button key={o.label} onClick={() => setIssueDate(o.value)} className={`chip min-h-7 px-2.5 text-[11px] ${issueDate === o.value ? "chip-on" : ""}`}>{o.label}</button>)}
            </div>
          </div>
        </div>
        {/* the dispatch number: the thing most likely to need checking against the register */}
        {recordOnly ? null : (
          <label className="card flex flex-col gap-2 border-2 border-[#9CC7AE] bg-brand-wash p-3.5">
            <span className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-semibold">Dispatch ref. no.</span>
              {lastUsed ? <span className="text-[12px] text-muted">Last used: <b className="text-soft">{lastUsed}</b></span> : null}
            </span>
            <span className="flex items-center gap-2 rounded-xl border-2 border-brand bg-white px-3">
              <span className="shrink-0 text-[12px] text-muted [overflow-wrap:anywhere]">{refPrefix}</span>
              <input inputMode="numeric" value={firstRef} onChange={(e) => setFirstRef(e.target.value.replace(/\D/g, ""))} aria-label="First ref. no."
                className="min-h-12 w-full min-w-0 bg-transparent font-display text-[24px] font-semibold outline-none" />
            </span>
            <span className="text-[12px] leading-snug text-soft">
              {due.length > 1 ? <>This batch uses <b>{firstRef || "…"} → {firstRef ? Number(firstRef) + due.length - 1 : "…"}</b> ({due.length} numbers).</> : <>This letter gets <b>{firstRef || "…"}</b>.</>}
              {" "}Check it against the dispatch register; change it if the register is further on.
            </span>
            {firstRef && lastUsed && Number(firstRef) <= lastUsed ? <span className="text-[12px] font-semibold text-[#9A2A1C]">{firstRef} is at or below the last ref used ({lastUsed}). That may repeat a number.</span> : null}
          </label>
        )}
        <div className={`card flex flex-col gap-2 p-3.5 ${recordOnly ? "border-[#C4B5FD] bg-[#F5F3FF]" : ""}`}>
          <button onClick={() => { setRecordOnly(!recordOnly); setErr(""); if (!recordOnly && issueDate === today) setIssueDate(addDays(today, -7)); }} className="flex items-center gap-3 text-left">
            <span className="flex-1"><span className="block text-[14px] font-semibold">Already sent on paper: record only</span><span className="block text-[12px] text-muted">For letters these businesses already received. Saves the date and each ref. no.; nothing is printed. New notices then continue after the highest ref. no. you enter.</span></span>
            <span className={`flex h-6 w-10 shrink-0 rounded-full p-0.5 ${recordOnly ? "justify-end bg-[#7C3AED]" : "justify-start bg-[#C9CFC8]"}`}><span className="h-5 w-5 rounded-full bg-white" /></span>
          </button>
          {recordOnly ? (
            <label className="flex flex-col gap-1.5 rounded-xl border-2 border-[#7C3AED] bg-white p-3">
              <span className="text-[14px] font-semibold">Ref. no. of these letters</span>
              <input className="min-h-12 w-full rounded-lg border border-[#C4B5FD] px-3 font-display text-[22px] font-semibold outline-none focus:border-[#7C3AED]" inputMode="numeric" placeholder="First ref, e.g. 3145" onChange={(e) => fillSeries(e.target.value.replace(/\D/g, ""))} />
              <span className="text-[12px] text-soft">Type the first letter's ref. no. and the rest fill in as a series, or type each one in the list below (every letter needs one).</span>
            </label>
          ) : null}
        </div>
        {recordOnly ? null : <>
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
        </>}
          <div className="hidden flex-col gap-2 lg:flex">
            {err ? <p className="text-[13px] font-medium text-red-700">{err}</p> : <p className="text-[12px] text-muted">{recordOnly ? "Saved to each business's history; nothing printed" : `One combined PDF (${due.length} pages) + dispatch register`}</p>}
            <button className="btn btn-primary" disabled={pending || !due.length || (!recordOnly && !firstRef)} onClick={generate}>{pending ? "Working…" : recordOnly ? `Record ${due.length} letter${due.length === 1 ? "" : "s"} as sent` : `Generate & record ${due.length} notices`}</button>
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
                  <div className="flex items-center gap-2 pr-3.5">
                    <button onClick={() => setEditing(editing === r.leadId ? null : r.leadId)} className="flex min-h-10 min-w-0 flex-1 items-center gap-2 py-2 pl-8 text-left text-[13px]">
                      <span className="min-w-0 truncate">{r.name}{overrides[r.leadId] ? <span className="ml-1.5 text-[11px] font-semibold text-[#8A4B00]">changed</span> : null}</span>
                      {recordOnly ? null : <span className="ml-auto shrink-0 text-muted">Ref {refOf(r.leadId)}</span>}
                    </button>
                    {recordOnly ? (
                      <input value={refs[r.leadId] ?? ""} onChange={(e) => setRefs({ ...refs, [r.leadId]: e.target.value })} placeholder="Ref no." inputMode="numeric" aria-label={`Ref. no. for ${r.name}`}
                        className={`h-10 w-28 shrink-0 rounded-lg border-2 bg-white px-2 text-right text-[15px] font-semibold outline-none focus:border-[#7C3AED] ${refs[r.leadId]?.trim() ? "border-edge" : "border-[#C4B5FD] bg-[#FBFAFF]"}`} />
                    ) : null}
                  </div>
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
          {err ? <p className="text-center text-[13px] font-medium text-red-700">{err}</p> : <p className="text-center text-[12px] text-muted">{recordOnly ? "Saved to each business's history; nothing printed" : `One combined PDF (${due.length} pages) + dispatch register`}</p>}
          <button className="btn btn-primary" disabled={pending || !due.length || (!recordOnly && !firstRef)} onClick={generate}>{pending ? "Working…" : recordOnly ? `Record ${due.length} letter${due.length === 1 ? "" : "s"} as sent` : `Generate & record ${due.length} notices`}</button>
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
