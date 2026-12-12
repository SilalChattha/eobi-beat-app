"use client";
/**
 * Generate notices with no connection. Two ways, like online:
 *  - Issue now: real ref nos. from the numbers this phone holds (taken from the office serial while online),
 *    a PDF made on the phone to print or share, saved on the server with those same numbers when back online.
 *  - Already sent on paper: record the date and each letter's ref no.
 */
import { useEffect, useMemo, useState } from "react";
import { letterOf, type LetterKey } from "@/lib/constants";
import { nextLetter } from "@/lib/letters";
import { todayPK, dmy } from "@/lib/dates";
import { saveOfflineIssue, saveRecordedLetters } from "@/lib/local/actions";
import { getMeta, setMeta, type LHeld } from "@/lib/local/db";
import { letterData, lettersPdf } from "@/lib/local/letters";
import { useSync } from "@/lib/local/status";
import type { LocalData } from "@/lib/local/views";
import type { LetterData } from "@/lib/pdf/letters";
import { Icon } from "@/components/Icon";
import { BackButton } from "@/components/BackButton";

const refNum = (r: string) => { const m = String(r).match(/(\d+)\s*$/); return m ? Number(m[1]) : null; };

/** Numbers this phone holds for a region that no letter has used yet (counting letters made on the phone). */
export function freeRefs(d: LocalData, officeId: number, held: LHeld[]) {
  const used = new Set<number>();
  for (const n of d.notices) {
    if (n.voided) continue;
    const lead = d.leads.find((l) => l.id === n.leadId);
    if (!lead || d.beats.find((b) => b.id === lead.beatId)?.officeId !== officeId) continue;
    const r = refNum(n.refNo); if (r !== null) used.add(r);
  }
  const out: number[] = [];
  for (const h of held.filter((x) => x.officeId === officeId)) for (let r = h.first; r <= h.last; r++) if (!used.has(r) && !h.used.includes(r)) out.push(r);
  return out.sort((a, b) => a - b);
}

export function LocalGenerate({ d, ids }: { d: LocalData; ids: number[] }) {
  const sync = useSync();
  const me = d.meta.me!;
  const [mode, setMode] = useState<"issue" | "paper">("issue");
  const [date, setDate] = useState(todayPK());
  const [sign, setSign] = useState(!!me.signatureDataUrl);
  const [pin, setPin] = useState("");
  const [foot, setFoot] = useState(me.showFooter);
  const [fName, setFName] = useState(me.footerName);
  const [fCell, setFCell] = useState(me.footerCell);
  const [refs, setRefs] = useState<Record<number, string>>({});
  const [held, setHeld] = useState<LHeld[]>(d.meta.held);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<null | { count: number; first?: number; last?: number; file?: File; queued: boolean; paper?: boolean }>(null);
  const [holding, setHolding] = useState(false);

  // which letter each business gets (same rule as online)
  const plan = useMemo(() => ids.map((id) => {
    const l = d.leads.find((x) => x.id === id);
    if (!l) return null;
    const ns = d.byLead.notices.get(id) ?? [];
    const next = l.resolved ? { type: null, reason: "Resolved" } : nextLetter(ns, l.status);
    return { lead: l, type: next.type as LetterKey | null, reason: next.reason };
  }).filter((x): x is NonNullable<typeof x> => !!x), [d, ids]);
  const due = plan.filter((p) => p.type);
  const officeIds = [...new Set(due.map((p) => d.beats.find((b) => b.id === p.lead.beatId)?.officeId).filter((x): x is number => !!x))];
  const officeId = officeIds.length === 1 ? officeIds[0] : null;
  const office = d.offices.find((o) => o.id === officeId);
  const free = officeId ? freeRefs(d, officeId, held) : [];
  const enough = free.length >= due.length;

  useEffect(() => { void getMeta().then((m) => setHeld(m.held)); }, [d]);

  const holdMore = async (count: number) => {
    if (!officeId) return;
    setHolding(true); setErr("");
    try {
      const r = await fetch("/api/sync/refs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reserve", officeId, count }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Couldn't hold numbers.");
      await setMeta({ held: j.held }); setHeld(j.held);
    } catch (e) { setErr((e as Error).message || "Needs a connection."); }
    finally { setHolding(false); }
  };

  const issue = async () => {
    setErr("");
    if (!officeId || !office) { setErr("These businesses are in different regions. Issue each region's letters separately."); return; }
    if (!enough) { setErr(`This phone holds ${free.length} free number${free.length === 1 ? "" : "s"}; you need ${due.length}.`); return; }
    if (sign && me.pinHash) {
      const bcrypt = (await import("bcryptjs")).default;
      if (!pin || !(await bcrypt.compare(pin, me.pinHash))) { setErr("PIN is wrong."); return; }
    }
    setBusy(true);
    try {
      const reserved: Record<number, number> = {}, overrides: Record<number, LetterKey> = {};
      due.forEach((p, i) => { reserved[p.lead.id] = free[i]; overrides[p.lead.id] = p.type!; });
      const footer = foot && fName.trim() ? { officerName: fName.trim(), officerCell: fCell.trim() } : null;
      const letters = due.map((p) => letterData(d, p.lead, { id: 0, type: p.type!, refNo: String(reserved[p.lead.id]), issueDate: date, signed: sign, footer: !!footer }, { sign, footer }))
        .filter((x): x is LetterData => !!x);
      const name = due.length === 1 ? `EOBI ${letterOf(due[0].type!).label} ${reserved[due[0].lead.id]} - ${due[0].lead.name}` : `EOBI notices ${free[0]}-${free[due.length - 1]}`;
      const file = await lettersPdf(letters, name);
      const r = await saveOfflineIssue({ leadIds: due.map((p) => p.lead.id), overrides, issueDate: date, officerName: footer?.officerName ?? "", officerCell: footer?.officerCell ?? "", sign, reserved });
      if (r.error) throw new Error(r.error);
      setDone({ count: due.length, first: free[0], last: free[due.length - 1], file, queued: r.queued });
    } catch (e) { setErr((e as Error).message || "Couldn't make the notices."); }
    finally { setBusy(false); }
  };

  const record = async () => {
    setErr("");
    const missing = due.filter((p) => !String(refs[p.lead.id] ?? "").trim());
    if (missing.length) { setErr(`Enter the ref. no. for ${missing.length === 1 ? missing[0].lead.name : `${missing.length} letters`}.`); return; }
    setBusy(true);
    try {
      const overrides: Record<number, LetterKey> = {};
      due.forEach((p) => { overrides[p.lead.id] = p.type!; });
      const r = await saveRecordedLetters({ leadIds: due.map((p) => p.lead.id), overrides, issueDate: date, officerName: "", officerCell: "", sign: false, recordOnly: true, refs });
      if (r.error) throw new Error(r.error);
      setDone({ count: due.length, queued: r.queued, paper: true });
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const fill = (start: string) => {
    const n = Number(start); if (!start || Number.isNaN(n)) return;
    const o: Record<number, string> = {}; due.forEach((p, i) => { o[p.lead.id] = String(n + i); }); setRefs(o);
  };

  if (done) return <Done d={d} done={done} single={due.length === 1 ? due[0].lead.id : null} />;

  return (
    <div className="flex flex-col gap-4 px-4 pb-10 pt-3 lg:px-0">
      <div className="flex items-center gap-2"><BackButton href="/leads" /><h1 className="font-display text-xl font-semibold">Generate notices</h1></div>
      <p className="rounded-xl bg-[#FFF8E8] px-3 py-2 text-[13px] text-[#7A4300]">No connection needed. Everything is saved on this phone and reaches the server by itself.</p>

      <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-xl bg-[#E9ECE8] p-1">
        {([["issue", "Issue now"], ["paper", "Already sent on paper"]] as const).map(([k, l]) => (
          <button key={k} role="radio" aria-checked={mode === k} onClick={() => setMode(k)} className={`min-h-10 rounded-lg text-[13px] font-semibold ${mode === k ? "bg-white shadow-sm" : "text-soft"}`}>{l}</button>
        ))}
      </div>

      <section className="card overflow-hidden">
        {plan.map((p) => (
          <div key={p.lead.id} className="flex items-center gap-3 border-b border-[#F1F3F0] px-3.5 py-2.5 last:border-0">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold">{p.lead.name}</span>
              <span className="block text-[12px] text-muted">{p.type ? letterOf(p.type).label : p.reason ?? "Nothing due"}</span>
            </span>
            {mode === "paper" && p.type ? <input value={refs[p.lead.id] ?? ""} onChange={(e) => setRefs({ ...refs, [p.lead.id]: e.target.value })} placeholder="Ref no." inputMode="numeric" aria-label={`Ref. no. for ${p.lead.name}`} className="h-10 w-28 rounded-lg border-2 border-[#C4B5FD] px-2 text-right text-[15px] font-semibold outline-none" /> : null}
          </div>
        ))}
      </section>

      <label className="card flex flex-col gap-1 px-3.5 py-2.5"><span className="label">Issue date</span><input type="date" value={date} max={todayPK()} onChange={(e) => setDate(e.target.value)} className="bg-transparent text-[15px] font-semibold outline-none" /></label>

      {mode === "issue" ? (
        <>
          <div className={`card flex flex-col gap-2 border-2 p-3.5 ${enough ? "border-[#9CC7AE] bg-brand-wash" : "border-[#E8C77A] bg-[#FFF8E8]"}`}>
            <span className="text-[14px] font-semibold">Ref. nos. held by this phone</span>
            {!officeId ? <span className="text-[13px] text-soft">Pick businesses from one region.</span> : (
              <span className="text-[13px] text-soft">
                {free.length ? <>{free.length} free{due.length ? <> · this batch uses <b>{office?.refPrefix}{free[0]}{due.length > 1 && free[due.length - 1] ? ` → ${free[due.length - 1]}` : ""}</b></> : null}</> : "None yet."}
                {!enough ? <> You need {due.length}.</> : null}
              </span>
            )}
            {officeId && sync.online ? (
              <div className="flex gap-2">
                {[10, 20, 50].map((n) => <button key={n} disabled={holding} onClick={() => void holdMore(n)} className="btn btn-ghost min-h-10 flex-1 text-[13px]">Hold {n} more</button>)}
              </div>
            ) : !enough ? <span className="text-[12px] text-[#7A4300]">Holding numbers needs a connection. Use &quot;Already sent on paper&quot; for now, or connect for a moment.</span> : null}
          </div>
          <div className="card flex flex-col gap-3 p-3.5">
            <label className="flex items-center gap-3"><input type="checkbox" checked={sign} disabled={!me.signatureDataUrl} onChange={(e) => setSign(e.target.checked)} className="h-5 w-5 accent-[#0E5A3C]" /><span className="text-[14px]">Sign with my signature{!me.signatureDataUrl ? " (add one in Settings)" : ""}</span></label>
            {sign && me.pinHash ? <input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="PIN" className="input h-11" /> : null}
            <label className="flex items-center gap-3"><input type="checkbox" checked={foot} onChange={(e) => setFoot(e.target.checked)} className="h-5 w-5 accent-[#0E5A3C]" /><span className="text-[14px]">Area officer at the foot</span></label>
            {foot ? (
              <div className="grid grid-cols-2 gap-2">
                <input className="input h-10" value={fName} onChange={(e) => setFName(e.target.value)} placeholder="Name" />
                <input className="input h-10" value={fCell} onChange={(e) => setFCell(e.target.value)} placeholder="Cell" />
              </div>
            ) : null}
          </div>
        </>
      ) : (
        <label className="card flex flex-col gap-1.5 border-2 border-[#7C3AED] p-3.5">
          <span className="text-[14px] font-semibold">Ref. no. of these letters</span>
          <input className="min-h-12 rounded-lg border border-[#C4B5FD] px-3 font-display text-[22px] font-semibold outline-none" inputMode="numeric" placeholder="First ref, e.g. 3145" onChange={(e) => fill(e.target.value.replace(/\D/g, ""))} />
          <span className="text-[12px] text-soft">The rest fill in as a series, or type each one above.</span>
        </label>
      )}

      {err ? <p className="text-[13px] font-medium text-red-700">{err}</p> : null}
      <button disabled={busy || !due.length || (mode === "issue" && (!enough || !officeId))} onClick={() => void (mode === "issue" ? issue() : record())} className="btn btn-primary min-h-12 text-[15px]">
        {busy ? "Working…" : mode === "issue" ? `Issue ${due.length} notice${due.length === 1 ? "" : "s"}` : `Record ${due.length} as sent`}
      </button>
    </div>
  );
}

function Done({ d, done, single }: { d: LocalData; done: { count: number; first?: number; last?: number; file?: File; queued: boolean; paper?: boolean }; single: number | null }) {
  void d;
  const [url] = useState(() => (done.file ? URL.createObjectURL(done.file) : ""));
  const canShare = typeof navigator !== "undefined" && !!done.file && !!navigator.canShare?.({ files: [done.file] });
  const share = async () => { if (done.file) try { await navigator.share({ files: [done.file], title: done.file.name }); } catch { /* closed */ } };
  const download = () => { if (!done.file) return; const a = document.createElement("a"); a.href = url; a.download = done.file.name; a.click(); };
  return (
    <div className="flex flex-col items-center gap-3 px-5 pt-10 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brand text-white"><Icon name="check" size={30} strokeWidth={3} /></span>
      <h1 className="font-display text-xl font-semibold">{done.paper ? `${done.count} letter${done.count === 1 ? "" : "s"} recorded` : `${done.count} notice${done.count === 1 ? "" : "s"} issued`}</h1>
      {!done.paper && done.first ? <p className="text-[14px] text-soft">Ref. {done.first}{done.last && done.last !== done.first ? ` – ${done.last}` : ""} · {dmy(todayPK())}</p> : null}
      <p className="max-w-sm text-[13px] text-soft">{done.queued ? "Saved on this phone. They'll be saved on the server, with these same numbers, as soon as there's a connection." : "Saved on the server."}</p>
      {done.file ? (
        <div className="flex w-full max-w-sm flex-col gap-2">
          {canShare ? <button onClick={() => void share()} className="btn btn-primary min-h-12 gap-1.5"><Icon name="upload" size={16} />Share / Save PDF</button> : null}
          <button onClick={download} className={`btn ${canShare ? "btn-ghost" : "btn-primary"} min-h-12 gap-1.5`}><Icon name="download" size={16} />Download PDF</button>
          {!canShare ? <button onClick={() => window.open(url, "_blank")} className="btn btn-ghost min-h-12 gap-1.5"><Icon name="doc" size={16} />Open to print</button> : null}
        </div>
      ) : null}
      <a href={single ? `/leads/${single}` : "/leads"} className="btn btn-ghost min-h-11">{single ? "Back to the business" : "Back to the list"}</a>
    </div>
  );
}
