"use client";
import { useEffect, useState } from "react";
import { checkStatusAction, requestCbaCheckAction } from "@/app/finder/actions";
import { Icon } from "./Icon";

export type CbaResult = { status?: string; matches?: { name: string; main_code?: string; sub_code?: string; region?: string; status?: string; eobi_address?: string; ips_current?: number | string; last_pay?: string; score?: number }[]; near?: string; searched?: string; error?: string };
type Check = { id: number; name: string; status: string; result: CbaResult | null };

export const cbaTone = (s = "") => /^registered\b/i.test(s) && !/but/i.test(s) ? "bg-[#DCF5E5] text-[#0B5A33]" : /possible|but/i.test(s) ? "bg-[#FFF1D6] text-[#7A4300]" : /not registered/i.test(s) ? "bg-[#FFE4DE] text-[#9A2A1C]" : "bg-[#EEF1ED] text-soft";

export function CbaResultView({ r }: { r: CbaResult }) {
  const m = r.matches?.[0];
  return (
    <div className="flex flex-col gap-1.5">
      <span className={`self-start rounded-md px-2 py-0.5 text-[12px] font-semibold ${cbaTone(r.status)}`}>{r.status || (r.error ? "Error" : "Done")}</span>
      {m ? (
        <span className="text-[12px] leading-snug text-soft">
          <b className="text-ink">{m.name}</b>{m.main_code ? ` · ${m.main_code}${m.sub_code ? "/" + m.sub_code : ""}` : ""}{m.region ? ` · ${m.region}` : ""}
          {m.status ? ` · ${m.status}` : ""}{m.ips_current !== undefined && m.ips_current !== "" ? ` · ${m.ips_current} IPs` : ""}{m.last_pay ? ` · last paid ${m.last_pay}` : ""}
          {m.eobi_address ? <span className="block text-muted">{m.eobi_address}</span> : null}
        </span>
      ) : null}
      {r.near ? <span className="text-[11px] text-muted">Close names: {r.near}</span> : null}
      {r.error ? <span className="text-[11px] text-[#9A2A1C]">{r.error}</span> : null}
    </div>
  );
}

/** Live CBA checks done by the office PC: ask for one, watch it come back. */
export function useLiveChecks(initial: number[] = []) {
  const [ids, setIds] = useState<number[]>(initial);
  const [checks, setChecks] = useState<Check[]>([]);
  useEffect(() => {
    if (!ids.length) return;
    let stop = false;
    const tick = async () => {
      const r = (await checkStatusAction(ids)) as Check[];
      if (stop) return;
      setChecks(r.sort((a, b) => b.id - a.id));
      if (r.some((c) => c.status === "queued" || c.status === "running")) setTimeout(tick, 4000);
    };
    void tick();
    return () => { stop = true; };
  }, [ids]);
  const ask = async (name: string, address = "", leadId?: number) => {
    const r = await requestCbaCheckAction(name, address, leadId);
    if ("id" in r && r.id) setIds((x) => (x.includes(r.id!) ? [...x] : [r.id!, ...x]));
    return r;
  };
  return { checks, ask };
}

export function LiveCheckList({ checks, helperOnline }: { checks: Check[]; helperOnline: boolean }) {
  if (!checks.length) return null;
  return (
    <section className="card flex flex-col gap-0 overflow-hidden">
      <div className="border-b border-line px-3.5 py-2.5 text-[14px] font-semibold">Live CBA checks</div>
      {checks.map((c) => (
        <div key={c.id} className="flex flex-col gap-1.5 border-b border-[#F1F3F0] px-3.5 py-2.5 last:border-0">
          <span className="text-[14px] font-semibold">{c.name}</span>
          {c.status === "done" || c.status === "error" ? <CbaResultView r={c.result ?? {}} /> : (
            <span className="flex items-center gap-2 text-[12px] text-muted">
              <Icon name="monitor" size={14} />{c.status === "running" ? "The office PC is checking…" : helperOnline ? "Waiting for the office PC…" : "Waiting: no office PC on the EOBI network right now. It will run when one is."}
            </span>
          )}
        </div>
      ))}
    </section>
  );
}
