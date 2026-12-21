"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { decideCbaAction } from "@/app/directory/actions";
import { MatchRow, VERDICT } from "./DirectoryTools";
import { CbaResultView, useLiveChecks, type CbaResult } from "./LiveChecks";
import { Icon } from "./Icon";
import { niceDate, timeAgo } from "@/lib/dates";
import { checkDirectoryAnywhere } from "@/lib/local/directory";
import { useLocalMode } from "@/lib/local/mode";

type Match = Parameters<typeof MatchRow>[0]["m"];

/**
 * Is this business already registered? Instantly from the EOBI directory (kept up to date from CBA by the office
 * PC), and live from CBA when asked. When the helper has matched this business to a CBA employer, the officer
 * confirms it here. Matches are a guide: the officer decides.
 */
export type CbaFlag = { mainCode: string; subCode: string; name: string; region: string; cbaStatus: string; score: number; state: string; foundAt: string;
  address: string | null; city: string | null; ips: number | null; regDate: string | null };

export function RegistrationCard({ lead, lastCheck, cbaOnline, flag }: {
  lead: { id: number; name: string; address: string; eobiNo: string };
  lastCheck: { id: number; status: string; result: CbaResult | null; doneAt: string | null } | null;
  cbaOnline: boolean;
  flag?: CbaFlag | null;
}) {
  const [decided, setDecided] = useState<"" | "yes" | "no">("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const [dir, setDir] = useState<{ matches: Match[]; searched: boolean; updated: string | null; local?: boolean } | null>(null);
  const [more, setMore] = useState(false);
  const localMode = useLocalMode();
  const { checks, ask } = useLiveChecks(lastCheck && (lastCheck.status === "queued" || lastCheck.status === "running") ? [lastCheck.id] : []);
  useEffect(() => {
    // on the phone when the directory is saved there (instant, offline), otherwise from the server
    checkDirectoryAnywhere(lead.eobiNo || lead.name, lead.address)
      .then((r) => setDir(r as never)).catch(() => setDir({ matches: [], searched: false, updated: null }));
  }, [lead.name, lead.address, lead.eobiNo]);
  const live = checks[0] ?? (lastCheck ? { ...lastCheck, name: lead.name } : null);
  const top = dir?.matches[0];

  return (
    <div className="card flex flex-col gap-2.5 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-[15px] font-semibold"><Icon name="shield" size={17} className="text-brand" />Registration</span>
        {dir?.updated ? <span className="text-[11px] text-muted">EOBI directory, {niceDate(String(dir.updated).slice(0, 10))}</span> : null}
      </div>
      {flag && !decided && !localMode ? (
        <div className="flex flex-col gap-2 rounded-xl border border-[#BFE3CB] bg-[#F1FAF4] p-3">
          <span className="text-[13px] font-semibold text-[#0B5A33]">Found in CBA: is this the same business?</span>
          <span className="text-[12px] leading-snug text-soft">
            <b className="text-ink">{flag.name}</b> · code <b className="text-ink">{flag.mainCode}{flag.subCode ? `/${flag.subCode}` : ""}</b>{flag.region ? ` · ${flag.region}` : ""}
            {flag.cbaStatus ? ` · ${flag.cbaStatus}` : ""}{flag.ips != null ? ` · ${flag.ips} IPs` : ""}{flag.regDate ? ` · since ${flag.regDate}` : ""}
            {flag.address || flag.city ? <span className="block text-muted">{[flag.address, flag.city].filter(Boolean).join(", ")}</span> : null}
          </span>
          <div className="flex gap-2">
            <button disabled={pending} onClick={() => start(async () => { const r = await decideCbaAction(lead.id, true); if (!("error" in r && r.error)) { setDecided("yes"); router.refresh(); } })}
              className="btn btn-primary min-h-9 flex-1 px-3 text-[13px]">Yes, mark Registered</button>
            <button disabled={pending} onClick={() => start(async () => { const r = await decideCbaAction(lead.id, false); if (!("error" in r && r.error)) setDecided("no"); })}
              className="btn btn-ghost min-h-9 flex-1 px-3 text-[13px]">Not this one</button>
          </div>
        </div>
      ) : decided ? <p className="text-[12px] text-muted">{decided === "yes" ? "Marked Registered." : "Noted: not this employer."}</p> : null}
      {!dir ? <p className="text-[13px] text-muted">Checking the directory…</p>
        : !dir.searched ? <p className="text-[13px] text-muted">The EOBI directory isn&apos;t filled yet. It fills itself from CBA once the office PC helper is connected to the CBA database.</p>
        : (
          <>
            <div className={`rounded-xl px-3 py-2 text-[13px] font-semibold ${!top ? "bg-[#FFF1EF] text-[#9A2A1C]" : VERDICT[top.verdict].cls}`}>
              {!top ? "Not in the EOBI directory: likely unregistered" : top.verdict === "match" ? "In the EOBI directory: probably registered" : top.verdict === "possible" ? "A similar name is in the EOBI directory: check it" : "Only loosely similar names in the EOBI directory"}
            </div>
            {dir.local ? <p className="text-[12px] text-muted">No signal: checked the copy on this phone (our regions only).</p> : null}
            {dir.matches.length ? (
              <div className="overflow-hidden rounded-xl border border-line">
                {(more ? dir.matches : dir.matches.slice(0, 2)).map((m) => <MatchRow key={m.id} m={m} />)}
                {dir.matches.length > 2 ? <button onClick={() => setMore(!more)} className="w-full py-1.5 text-[12px] font-semibold text-brand">{more ? "Fewer" : `${dir.matches.length - 2} more`}</button> : null}
              </div>
            ) : null}
          </>
        )}
      {localMode ? <p className="border-t border-line pt-2.5 text-[12px] text-muted">Live CBA check needs a connection (it runs on the office PC).</p> : null}
      <div className={`flex flex-col gap-1.5 border-t border-line pt-2.5 ${localMode ? "hidden" : ""}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold">Live CBA</span>
          <button onClick={() => void ask(lead.name, lead.address, lead.id)} disabled={!!live && (live.status === "queued" || live.status === "running")}
            className="btn btn-ghost min-h-9 gap-1.5 px-3 text-[13px] disabled:opacity-60"><Icon name="monitor" size={15} />{live?.status === "done" ? "Check again" : "Check live in CBA"}</button>
        </div>
        {live ? (
          live.status === "done" || live.status === "error" ? (
            <div className="flex flex-col gap-1"><CbaResultView r={live.result ?? {}} />{"doneAt" in live && live.doneAt ? <span className="text-[11px] text-muted">Checked {timeAgo(String(live.doneAt))}</span> : null}</div>
          ) : <p className="text-[12px] text-muted">{live.status === "running" ? "The office PC is checking…" : cbaOnline ? "Waiting for the office PC…" : "Waiting: no office PC on the EOBI network right now. It will run when one is on."}</p>
        ) : <p className="text-[12px] text-muted">Runs on an office PC with the Beat App helper, on the EOBI network{cbaOnline ? " (one is on now)" : ""}.</p>}
      </div>
    </div>
  );
}
