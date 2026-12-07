"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { LETTERS } from "@/lib/constants";
import { pdfView } from "@/lib/pdfLink";
import { REPRINT_PART } from "@/lib/reprint";
import { BigReprint } from "./BigReprint";
import { DispatchList } from "./DispatchList";
import { ReprintOptions, reprintQuery, useReprintOptions, type ReprintDefaults } from "./ReprintOptions";
import { Icon } from "./Icon";
import { useBackClose } from "./useBackClose";

type N = { id: number; leadId: number; type: string; refNo: string; issueDate: string; voided?: boolean };

/**
 * For the businesses selected in a list: reprint notices already sent, as one PDF, with their original
 * ref numbers and dates (nothing new is issued, no dispatch numbers used).
 */
export function ReprintSent({ leads, notices, defaults }: { leads: { id: number; name: string }[]; notices: N[]; defaults: ReprintDefaults }) {
  const [open, setOpen] = useState(false);
  const sent = useMemo(() => {
    const ids = new Set(leads.map((l) => l.id));
    return notices.filter((n) => ids.has(n.leadId) && !n.voided);
  }, [leads, notices]);
  if (!sent.length) return null;
  return (
    <>
      <button onClick={() => setOpen(true)} className="flex min-h-9 shrink-0 items-center gap-1 rounded-lg border border-[#9CC7AE] bg-brand-wash px-2.5 text-[12px] font-semibold text-brand"><Icon name="doc" size={14} />Reprint sent</button>
      {open ? <Sheet leads={leads} sent={sent} defaults={defaults} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function Sheet({ leads, sent, defaults, onClose }: { leads: { id: number; name: string }[]; sent: N[]; defaults: ReprintDefaults; onClose: () => void }) {
  const [opts, setOpts] = useReprintOptions(defaults);
  const rq = reprintQuery(opts, defaults.hasSignature);
  useBackClose(onClose);
  const router = useRouter();
  const [which, setWhich] = useState<string>("latest");
  const [big, setBig] = useState(false);
  // newest first within each business, businesses in the order they appear in the list
  const byLead = useMemo(() => {
    const m = new Map<number, N[]>();
    for (const n of sent) m.set(n.leadId, [...(m.get(n.leadId) ?? []), n]);
    for (const v of m.values()) v.sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.id - a.id);
    return m;
  }, [sent]);
  const pick = (w: string) => leads.flatMap((l) => {
    const ns = byLead.get(l.id) ?? [];
    if (w === "latest") return ns.slice(0, 1);
    if (w === "all") return [...ns].reverse(); // a business's letters in the order they were sent
    return ns.filter((n) => n.type === w).slice(0, 1);
  });
  const options = [
    { key: "latest", label: "Latest notice of each", sub: "The most recent letter sent to each business" },
    ...LETTERS.map((L) => ({ key: L.key, label: L.label, sub: "" })),
    { key: "all", label: "All sent notices", sub: "Every letter, in the order they were sent" },
  ].map((o) => ({ ...o, n: pick(o.key).length })).filter((o) => o.n > 0);
  const chosen = pick(which);
  const missing = leads.filter((l) => !(byLead.get(l.id)?.length)).length;
  const back = typeof window !== "undefined" ? window.location.pathname + window.location.search : "/leads";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-center" role="dialog" aria-modal="true" aria-label="Reprint sent notices">
      <button className="absolute inset-0 bg-[rgba(15,26,20,0.38)]" aria-label="Close" onClick={onClose} />
      <div className="sheet-enter safe-bottom relative flex max-h-[90dvh] w-full max-w-xl flex-col gap-4 overflow-y-auto rounded-t-3xl bg-white px-5 pb-4 pt-2 lg:max-w-lg lg:rounded-3xl lg:px-6 lg:pt-5">
        <span className="mx-auto h-[5px] w-10 rounded bg-[#D3D8D2] lg:hidden" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="font-display text-xl font-semibold">Reprint sent notices</div>
            <div className="text-[13px] text-muted">{leads.length} selected · same ref numbers and dates, nothing new issued</div>
          </div>
          <button onClick={onClose} aria-label="Close" className="btn btn-ghost min-h-10 w-10 shrink-0 p-0"><Icon name="x" size={18} /></button>
        </div>
        <div role="radiogroup" className="flex flex-col gap-1.5">
          {options.map((o) => (
            <button key={o.key} role="radio" aria-checked={which === o.key} onClick={() => setWhich(o.key)}
              className={`flex min-h-12 items-center gap-3 rounded-xl border px-3 py-2 text-left ${which === o.key ? "border-brand bg-brand-wash" : "border-edge bg-white"}`}>
              <span className={`h-4 w-4 shrink-0 rounded-full border-2 ${which === o.key ? "border-brand bg-brand shadow-[inset_0_0_0_2px_white]" : "border-[#B8C0B9]"}`} />
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold">{o.label}</span>
                {o.sub ? <span className="block text-[12px] text-muted">{o.sub}</span> : null}
              </span>
              <span className="shrink-0 text-[13px] font-semibold text-soft">{o.n}</span>
            </button>
          ))}
        </div>
        {missing ? <p className="text-[12px] text-muted">{missing} of the selected {missing === 1 ? "has" : "have"} no notice sent yet.</p> : null}
        <ReprintOptions d={defaults} o={opts} set={setOpts} collapsible />
        <button disabled={!chosen.length} onClick={() => {
          if (chosen.length > REPRINT_PART) { setBig(true); return; }
          // close this sheet (its own history step) first, then open the PDF, so Back from the PDF returns to the list
          const url = pdfView(`/api/notices/reprint?ids=${chosen.map((n) => n.id).join(",")}${rq ? "&" + rq : ""}`, `Sent notices (${chosen.length})`, back);
          window.addEventListener("popstate", () => setTimeout(() => router.push(url), 0), { once: true });
          window.history.back();
        }} className="btn btn-primary min-h-12 gap-2 text-[15px]"><Icon name="doc" size={18} />Open {chosen.length} letter{chosen.length === 1 ? "" : "s"} as one PDF</button>
        <DispatchList ids={chosen.map((n) => n.id)} officer={opts.foot ? opts.name : ""} label={`Dispatch list of these ${chosen.length}`} className="btn btn-ghost min-h-11 gap-1.5 text-[14px]" />
      </div>
      {big ? <BigReprint ids={chosen.map((n) => n.id)} name={`Sent notices (${chosen.length})`} query={rq} onClose={() => setBig(false)} /> : null}
    </div>
  );
}
