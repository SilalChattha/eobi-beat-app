"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { LETTERS, letterOf } from "@/lib/constants";
import { dmy } from "@/lib/dates";
import { pdfView } from "@/lib/pdfLink";
import { REPRINT_PART } from "@/lib/reprint";
import { BigReprint } from "./BigReprint";
import { DispatchList } from "./DispatchList";
import { ReprintOptions, reprintQuery, useReprintOptions, type ReprintDefaults } from "./ReprintOptions";
import { Icon } from "./Icon";

export type SentRow = { id: number; leadId: number; name: string; area: string; type: string; refNo: string; issueDate: string; recorded: boolean };

/**
 * Every notice already sent in the officer's beats: find by business or ref no., by letter or date, and
 * reprint any set of them as one PDF with their original refs and dates.
 */
export function SentNotices({ rows, refPrefix, defaults }: { rows: SentRow[]; refPrefix: string; defaults: ReprintDefaults }) {
  const [q, setQ] = useState("");
  const [opts, setOpts] = useReprintOptions(defaults);
  const rq = reprintQuery(opts, defaults.hasSignature);
  const [big, setBig] = useState(false);
  const [type, setType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sel, setSel] = useState<Set<number>>(new Set());
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase().replace(refPrefix.toLowerCase(), "");
    return rows.filter((r) => (!type || r.type === type) && (!from || r.issueDate >= from) && (!to || r.issueDate <= to)
      && (!t || r.name.toLowerCase().includes(t) || r.refNo.toLowerCase().includes(t) || r.area.toLowerCase().includes(t)));
  }, [rows, q, type, from, to]);
  const all = shown.length > 0 && shown.every((r) => sel.has(r.id));
  const chosen = shown.filter((r) => sel.has(r.id));
  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="flex flex-col gap-3 px-4 pb-40 lg:px-0">
      <div className="card flex flex-col gap-2.5 p-3">
        <div className="flex items-center gap-2 rounded-xl border border-edge bg-white px-3">
          <Icon name="search" size={17} className="text-muted" />
          <input className="min-h-11 flex-1 bg-transparent text-[15px] outline-none" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Business, area or ref no." />
          {q ? <button onClick={() => setQ("")} aria-label="Clear" className="text-muted"><Icon name="x" size={16} /></button> : null}
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          <button onClick={() => setType("")} className={`chip shrink-0 ${!type ? "chip-on" : ""}`}>All letters</button>
          {LETTERS.map((L) => <button key={L.key} onClick={() => setType(L.key)} className={`chip shrink-0 ${type === L.key ? "chip-on" : ""}`}>{L.label}</button>)}
        </div>
        <div className="flex items-center gap-2 text-[13px]">
          <span className="text-muted">Sent</span>
          <input type="date" className="input min-h-10 w-0 min-w-0 flex-1 px-2 py-1 text-[13px]" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
          <span className="text-muted">to</span>
          <input type="date" className="input min-h-10 w-0 min-w-0 flex-1 px-2 py-1 text-[13px]" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        </div>
      </div>
      <ReprintOptions d={defaults} o={opts} set={setOpts} collapsible />

      {!shown.length ? <p className="p-6 text-center text-[14px] text-muted">{rows.length ? "No sent notices match." : "No notices sent yet."}</p> : (
        <div className="card overflow-hidden">
          <label className="flex items-center gap-3 border-b border-line bg-paper px-3.5 py-2 text-[12px] font-semibold text-soft">
            <input type="checkbox" className="h-4 w-4 accent-[#0E5A3C]" checked={all} onChange={(e) => setSel(e.target.checked ? new Set(shown.map((r) => r.id)) : new Set())} />
            Select all {shown.length} shown
          </label>
          {shown.slice(0, 500).map((r) => {
            const L = letterOf(r.type);
            return (
              <div key={r.id} className="flex items-center gap-2 border-b border-[#F1F3F0] px-3.5 py-2.5 last:border-0">
                <label className="-my-2 -ml-2 flex h-11 w-9 shrink-0 cursor-pointer items-center justify-center"><input type="checkbox" className="h-[18px] w-[18px] accent-[#0E5A3C]" checked={sel.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Select ${r.name}`} /></label>
                <Link href={`/leads/${r.leadId}`} className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold">{r.name}</span>
                  <span className="flex items-center gap-1.5 text-[12px] text-muted">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: L?.color }} />
                    <span className="truncate">{L?.label ?? r.type} · Ref {r.refNo} · {dmy(r.issueDate)}{r.recorded ? " · recorded" : ""}</span>
                  </span>
                </Link>
                <Link href={pdfView(`/api/notices/letter/${r.id}${rq ? "?" + rq : ""}`, `EOBI ${L?.label ?? "notice"} ${r.refNo} - ${r.name}`, "/notices?tab=sent")} className="btn btn-ghost min-h-9 shrink-0 px-3 text-[12px]">PDF</Link>
              </div>
            );
          })}
          {shown.length > 500 ? <p className="p-3 text-center text-[12px] text-muted">Showing the first 500. Narrow the search or dates to see the rest.</p> : null}
        </div>
      )}

      {chosen.length ? (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 flex min-h-[92px] flex-col justify-center border-t border-line bg-white px-4 py-3 lg:left-60 lg:min-h-0">
          <div className="mx-auto flex w-full max-w-xl flex-col gap-2">
            <span className="text-[13px]"><b>{chosen.length.toLocaleString()} selected</b> <button onClick={() => setSel(new Set())} className="ml-1 font-semibold text-muted">Clear</button></span>
            <div className="flex gap-2">
              <DispatchList ids={chosen.map((r) => r.id)} officer={opts.foot ? opts.name : ""} className="btn btn-ghost min-h-11 flex-1 gap-1.5 px-3 text-[14px]" />
              {chosen.length > REPRINT_PART ? (
                <button onClick={() => setBig(true)} className="btn btn-primary min-h-11 flex-[1.4] gap-1.5 px-3 text-[14px]"><Icon name="doc" size={16} />Reprint as one PDF</button>
              ) : (
                <Link href={pdfView(`/api/notices/reprint?ids=${chosen.map((r) => r.id).join(",")}${rq ? "&" + rq : ""}`, `Sent notices (${chosen.length})`, "/notices?tab=sent")}
                  className="btn btn-primary min-h-11 flex-[1.4] gap-1.5 px-3 text-[14px]"><Icon name="doc" size={16} />Reprint as one PDF</Link>
              )}
            </div>
          </div>
        </div>
      ) : null}
      {big ? <BigReprint ids={chosen.map((r) => r.id)} name={`Sent notices (${chosen.length})`} query={rq} onClose={() => setBig(false)} /> : null}
    </div>
  );
}
