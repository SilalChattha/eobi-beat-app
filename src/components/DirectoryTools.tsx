"use client";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { checkDirectoryAnywhere } from "@/lib/local/directory";

type Match = { id: number; name: string; mainCode: string; subCode: string; address: string; city: string; ips: number | null; score: number; verdict: "match" | "possible" | "weak"; region: string; status?: string };

export const VERDICT = {
  match: { label: "Registered", cls: "bg-[#DCF5E5] text-[#0B5A33]" },
  possible: { label: "Possible match", cls: "bg-[#FFF1D6] text-[#7A4300]" },
  weak: { label: "Similar name", cls: "bg-[#EEF1ED] text-soft" },
};

export function MatchRow({ m }: { m: Match }) {
  return (
    <div className="flex items-start gap-3 border-b border-[#F1F3F0] px-3.5 py-2.5 last:border-0">
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold">{m.name}</span>
        <span className="block text-[12px] text-muted">
          {m.mainCode ? <>Code <b className="font-semibold text-soft">{m.mainCode}{m.subCode ? `/${m.subCode}` : ""}</b> · </> : null}
          {[m.address, m.city, m.region].filter(Boolean).join(", ") || "No address"}{m.ips != null ? ` · ${m.ips} IPs` : ""}
          {m.status && !/^active$/i.test(m.status) ? <b className="font-semibold text-[#9A2A1C]"> · {m.status}</b> : null}
        </span>
      </span>
      <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${VERDICT[m.verdict].cls}`}>{VERDICT[m.verdict].label}</span>
    </div>
  );
}

/** Type a business name (or registration number) and see if it's in the EOBI directory. */
export function DirectoryCheck({ hasDirectory, onLive }: { hasDirectory: boolean; onLive?: (name: string) => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ matches: Match[]; local?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.trim().length < 3) { setRes(null); return; }
    const t = setTimeout(async () => {
      setBusy(true);
      try { setRes((await checkDirectoryAnywhere(q)) as never); } catch { setRes({ matches: [] }); } finally { setBusy(false); }
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const top = res?.matches[0];
  return (
    <section className="card flex flex-col gap-3 p-3.5">
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand text-white"><Icon name="search" size={18} /></span>
        <div><div className="text-[15px] font-semibold">Check a business</div><div className="text-[12px] text-muted">Name or registration number, as they tell you</div></div>
      </div>
      <input className="input text-[16px]" value={q} onChange={(e) => setQ(e.target.value)} placeholder={hasDirectory ? "e.g. Al Habib Property or 1234567" : "The EOBI directory isn't filled yet"} disabled={!hasDirectory} autoComplete="off" />
      {q.trim().length >= 3 && res ? (
        <>
          <div className={`rounded-xl px-3.5 py-2.5 text-[14px] font-semibold ${!top ? "bg-[#FFF1EF] text-[#9A2A1C]" : top.verdict === "match" ? "bg-[#EEF9F1] text-[#0B5A33]" : "bg-[#FFF8EA] text-[#7A4D00]"}`}>
            {!top ? "Not in the EOBI directory: likely unregistered" : top.verdict === "match" ? `Registered: ${top.name}` : "Not sure: check the closest names below"}
          </div>
          {res.local ? <p className="-mt-1 text-[12px] text-muted">No signal: checked the copy on this phone, which has our regions only.</p> : null}
          {res.matches.length ? <div className="overflow-hidden rounded-xl border border-line">{res.matches.map((m) => <MatchRow key={m.id} m={m} />)}</div> : null}
          {onLive ? <button onClick={() => onLive(q.trim())} className="self-start text-[13px] font-semibold text-brand">Check live in CBA (office PC) ›</button> : null}
        </>
      ) : busy ? <p className="text-[12px] text-muted">Searching…</p> : null}
    </section>
  );
}
