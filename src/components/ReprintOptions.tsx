"use client";
import { useEffect, useState } from "react";
import Link from "next/link";

const KEY = "beat-reprint-opts";

export type ReprintDefaults = {
  hasSignature: boolean;
  footerName: string; footerCell: string; showFooter: boolean;
  team: { id: number; name: string; phone: string }[];
};
export type ReprintOpts = { sign: boolean; foot: boolean; name: string; cell: string };

/**
 * What a reprint adds to letters that have nothing on record (e.g. recorded from paper): my signature and an
 * area officer at the foot. Remembered on this device. Letters that already have them keep the originals.
 */
export function useReprintOptions(d: ReprintDefaults) {
  const [o, setO] = useState<ReprintOpts>({ sign: true, foot: d.showFooter, name: d.footerName, cell: d.footerCell });
  useEffect(() => {
    try { const s = JSON.parse(localStorage.getItem(KEY) ?? "null"); if (s && typeof s === "object") setO((p) => ({ ...p, ...s, name: s.name || p.name })); } catch { /* none */ }
  }, []);
  const set = (patch: Partial<ReprintOpts>) => setO((p) => { const n = { ...p, ...patch }; try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  return [o, set] as const;
}

/** Query string for the reprint / letter routes: "sign=1&fn=…&fc=…" (no leading separator). */
export function reprintQuery(o: ReprintOpts, hasSignature: boolean) {
  const q = new URLSearchParams();
  if (o.sign && hasSignature) q.set("sign", "1");
  if (o.foot && o.name.trim()) { q.set("fn", o.name.trim().slice(0, 80)); q.set("fc", o.cell.trim().slice(0, 40)); }
  return q.toString();
}

const Switch = ({ on }: { on: boolean }) => (
  <span className={`flex h-6 w-10 shrink-0 rounded-full p-0.5 ${on ? "justify-end bg-brand" : "justify-start bg-[#C9CFC8]"}`}><span className="h-5 w-5 rounded-full bg-white" /></span>
);

export function ReprintOptions({ d, o, set, collapsible = false }: { d: ReprintDefaults; o: ReprintOpts; set: (p: Partial<ReprintOpts>) => void; collapsible?: boolean }) {
  const [open, setOpen] = useState(!collapsible);
  const summary = [d.hasSignature ? (o.sign ? "my signature" : "unsigned") : "unsigned", o.foot && o.name.trim() ? `area officer ${o.name.trim()}` : "no area officer"].join(" · ");
  return (
    <div className="card flex flex-col gap-3 p-3.5">
      {collapsible ? (
        <button onClick={() => setOpen(!open)} className="flex items-center gap-2 text-left" aria-expanded={open}>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold">Print with</span>
            <span className="block truncate text-[12px] text-muted">{summary}</span>
          </span>
          <span className="shrink-0 text-[13px] font-semibold text-brand">{open ? "Done" : "Change"}</span>
        </button>
      ) : <span className="text-[14px] font-semibold">Print with</span>}
      {open ? (
        <>
          {d.hasSignature ? (
            <button type="button" role="switch" aria-checked={o.sign} aria-label="Sign with my signature" onClick={() => set({ sign: !o.sign })} className="flex w-full items-center gap-3 text-left">
              <span className="min-w-0 flex-1"><span className="block text-[14px]">Sign with my signature</span></span>
              <Switch on={o.sign} />
            </button>
          ) : <p className="text-[12px] text-muted">No signature saved. <Link href="/settings" className="font-semibold text-brand">Add your signature</Link> to sign reprints.</p>}
          <button type="button" role="switch" aria-checked={o.foot} aria-label="Area officer at the foot" onClick={() => set({ foot: !o.foot })} className="flex w-full items-center gap-3 text-left">
            <span className="min-w-0 flex-1"><span className="block text-[14px]">Area officer at the foot</span><span className="block text-[12px] text-muted">AREA OFFICER / CELL NUMBER</span></span>
            <Switch on={o.foot} />
          </button>
          {o.foot ? (
            <>
              {d.team.length > 1 ? (
                <div className="flex flex-wrap gap-1.5">
                  {d.team.map((m) => <button key={m.id} onClick={() => set({ name: m.name, cell: m.phone })} className={`chip min-h-8 text-[12px] ${o.name === m.name ? "chip-on" : ""}`}>{m.name}</button>)}
                </div>
              ) : null}
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5"><span className="label">Area officer</span><input className="input h-10" value={o.name} onChange={(e) => set({ name: e.target.value })} placeholder="Name" /></label>
                <label className="flex flex-col gap-0.5"><span className="label">Cell number</span><input className="input h-10" value={o.cell} onChange={(e) => set({ cell: e.target.value })} placeholder="03xx-xxxxxxx" /></label>
              </div>
            </>
          ) : null}
          <p className="text-[11px] leading-snug text-muted">Added only to letters with none on record, like ones recorded from paper. Letters issued with a signature or area officer keep their originals.</p>
        </>
      ) : null}
    </div>
  );
}
