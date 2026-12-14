"use client";
import { useMemo, useState } from "react";
import { Icon } from "./Icon";
import { useBackClose } from "./useBackClose";
import { ruleSet, suggest, type Column, type Rule, type Targets } from "@/lib/targets";

const KIND_WORD = { number: "numbers", choice: "options", text: "text" } as const;

/** Set up high-value targets for a list: rank by a number column, and keep only businesses that meet conditions. */
export function TargetsSheet({ cols, value, count, total, onApply, onClose }: {
  cols: Column[]; value: Targets; count: (t: Targets) => number; total: number;
  onApply: (t: Targets) => void; onClose: () => void;
}) {
  useBackClose(onClose);
  const [t, setT] = useState<Targets>(value.rank || value.rules.length ? value : suggest(cols));
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState("");
  const numCols = cols.filter((c) => c.kind === "number");
  const n = useMemo(() => count({ ...t, on: true }), [t, count]);
  const col = (id: string) => cols.find((c) => c.id === id);
  const setRule = (i: number, r: Rule) => setT({ ...t, rules: t.rules.map((x, j) => (j === i ? r : x)) });
  const add = (c: Column) => { setT({ ...t, rules: [...t.rules, { col: c.id }] }); setAdding(false); setFind(""); };
  const numIn = (v: string) => (v.trim() === "" || Number.isNaN(Number(v)) ? null : Number(v));

  return (
    <div className="fixed inset-0 z-[1300] flex items-end justify-center lg:items-center" role="dialog" aria-modal="true" aria-label="High-value targets">
      <button className="absolute inset-0 bg-[rgba(15,26,20,0.38)]" aria-label="Close" onClick={onClose} />
      <div className="sheet-enter safe-bottom relative flex max-h-[92dvh] w-full max-w-xl flex-col rounded-t-3xl bg-white shadow-[0_-8px_30px_rgba(0,0,0,0.12)] lg:max-w-lg lg:rounded-3xl">
        <div className="flex items-start gap-3 px-5 pb-3 pt-4">
          <span className="min-w-0 flex-1">
            <span className="block font-display text-xl font-semibold">High-value targets</span>
            <span className="block text-[13px] text-muted">Rank and filter by any column from your sheet.</span>
          </span>
          <button onClick={onClose} aria-label="Close" className="btn btn-ghost min-h-10 w-10 shrink-0 p-0"><Icon name="x" size={18} /></button>
        </div>

        <div className="flex flex-col gap-5 overflow-y-auto px-5 pb-4">
          {!cols.length ? <p className="rounded-xl bg-paper p-3 text-[13px] text-soft">This list has no extra columns to work with. Columns from the uploaded sheet (estimates, ratings, checks) show up here.</p> : null}

          {/* rank */}
          <section className="flex flex-col gap-2">
            <span className="text-[14px] font-semibold">Rank by <span className="font-normal text-muted">(biggest first)</span></span>
            {numCols.length ? (
              <div className="flex flex-wrap gap-1.5">
                <button onClick={() => setT({ ...t, rank: null })} className={`chip ${!t.rank ? "chip-on" : ""}`}>Don&apos;t rank</button>
                {numCols.map((c) => <button key={c.id} onClick={() => setT({ ...t, rank: c.id })} className={`chip ${t.rank === c.id ? "chip-on" : ""}`}>{c.label}</button>)}
              </div>
            ) : <p className="text-[12px] text-muted">No number columns in this list.</p>}
            {t.rank ? <p className="text-[12px] text-muted">Grouped by building or area, the groups with the most {col(t.rank)?.label ?? ""} come first.</p> : null}
          </section>

          {/* conditions */}
          <section className="flex flex-col gap-2">
            <span className="text-[14px] font-semibold">Only show businesses where</span>
            {t.rules.map((r, i) => {
              const c = col(r.col);
              if (!c) return null;
              return (
                <div key={i} className={`flex flex-col gap-2 rounded-xl border p-3 ${ruleSet(r) ? "border-[#9CC7AE] bg-brand-wash" : "border-edge"}`}>
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{c.label}</span>
                    <button onClick={() => setT({ ...t, rules: t.rules.filter((_, j) => j !== i) })} aria-label={`Remove ${c.label}`} className="btn btn-ghost min-h-8 w-8 shrink-0 p-0"><Icon name="x" size={15} /></button>
                  </div>
                  {c.kind === "number" ? (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex flex-col gap-0.5"><span className="label">At least</span>
                        <input className="input h-11" inputMode="decimal" value={r.min ?? ""} placeholder={String(c.min ?? "")} onChange={(e) => setRule(i, { ...r, min: numIn(e.target.value) })} /></label>
                      <label className="flex flex-col gap-0.5"><span className="label">At most</span>
                        <input className="input h-11" inputMode="decimal" value={r.max ?? ""} placeholder={String(c.max ?? "")} onChange={(e) => setRule(i, { ...r, max: numIn(e.target.value) })} /></label>
                      <span className="col-span-2 text-[11px] text-muted">Values in this list run from {c.min} to {c.max}. Businesses with no value are left out.</span>
                    </div>
                  ) : c.kind === "choice" ? (
                    <>
                    <div className="flex flex-wrap gap-1.5">
                      {c.options!.map((o) => {
                        const on = !!r.values?.some((v) => v.toLowerCase() === o.value.toLowerCase());
                        return (
                          <button key={o.value} aria-pressed={on} onClick={() => setRule(i, { ...r, values: on ? (r.values ?? []).filter((v) => v.toLowerCase() !== o.value.toLowerCase()) : [...(r.values ?? []), o.value] })}
                            className={`chip min-h-9 text-[13px] ${on ? "chip-on" : ""}`}>{o.value} <span className="opacity-60">· {o.count}</span></button>
                        );
                      })}
                    </div>
                    <input className="input h-10" value={r.text ?? ""} placeholder="Or any containing… (e.g. active)" onChange={(e) => setRule(i, { ...r, text: e.target.value })} />
                    </>
                  ) : (
                    <input className="input h-11" value={r.text ?? ""} placeholder="Contains…" onChange={(e) => setRule(i, { ...r, text: e.target.value })} />
                  )}
                </div>
              );
            })}
            {adding ? (
              <div className="flex flex-col gap-2 rounded-xl border border-edge p-2">
                {cols.length > 8 ? <input autoFocus className="input h-10" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a column" /> : null}
                <div className="flex max-h-64 flex-col overflow-y-auto">
                  {cols.filter((c) => c.label.toLowerCase().includes(find.trim().toLowerCase())).map((c) => (
                    <button key={c.id} onClick={() => add(c)} className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-left hover:bg-paper">
                      <span className="min-w-0 flex-1 truncate text-[14px]">{c.label}</span>
                      <span className="shrink-0 text-[11px] text-muted">{c.kind === "choice" ? `${c.options!.length} ${KIND_WORD[c.kind]}` : KIND_WORD[c.kind]} · {c.filled} filled</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : cols.length ? (
              <button onClick={() => setAdding(true)} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-[#C9CFC8] text-[14px] font-semibold text-brand"><Icon name="plus" size={16} />Add a condition</button>
            ) : null}
            {cols.length ? <button onClick={() => setT(suggest(cols))} className="self-start text-[13px] font-semibold text-brand">Suggest from this list&apos;s columns</button> : null}
          </section>
        </div>

        <div className="flex items-center gap-2 border-t border-line px-5 py-3">
          <span className="min-w-0 flex-1 text-[13px] text-soft"><b className="text-[16px] text-ink">{n.toLocaleString()}</b> of {total.toLocaleString()} match</span>
          {value.on ? <button onClick={() => { onApply({ ...t, on: false }); onClose(); }} className="btn btn-ghost min-h-11 px-3 text-[14px]">Turn off</button> : null}
          <button disabled={!t.rank && !t.rules.some(ruleSet)} onClick={() => { onApply({ ...t, on: true, rules: t.rules.filter(ruleSet) }); onClose(); }} className="btn btn-primary min-h-11 px-4 text-[14px]">Show {n.toLocaleString()}</button>
        </div>
      </div>
    </div>
  );
}
