"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as XLSX from "xlsx";
import { addResultsAction } from "@/app/finder/actions";
import { jobState, MODE_LABEL, SECTOR_LABEL, type JobView } from "@/lib/finder";
import { JobControls, JobProgress, TONE, useLivePage } from "./FinderHome";
import { cbaTone } from "./LiveChecks";
import { Icon } from "./Icon";

export type ResultView = {
  id: number; name: string; sector: string; rejected: string; cbaStatus: string; priority: string; leadId: number | null;
  category: string; address: string; phone: string; website: string; reviews: number; rating: string; sizeReason: string; url: string;
  distance: number; cbaMatch: string; dir: { verdict: string; name: string; code: string } | null;
};

const TABS = [
  { key: "leads", label: "Likely unregistered", test: (r: ResultView) => r.cbaStatus === "Not registered" || (!r.cbaStatus && r.dir?.verdict === "none") },
  { key: "verify", label: "To verify", test: (r: ResultView) => /^Possible/.test(r.cbaStatus) || /but|Error/.test(r.cbaStatus) || (!r.cbaStatus && (r.dir?.verdict === "possible" || r.dir?.verdict === "weak")) },
  { key: "registered", label: "Registered", test: (r: ResultView) => /^Registered/.test(r.cbaStatus) && !/but/.test(r.cbaStatus) || (!r.cbaStatus && r.dir?.verdict === "match") },
  { key: "unchecked", label: "Not checked yet", test: (r: ResultView) => !r.cbaStatus && !r.dir },
] as const;
const PRIO: Record<string, string> = { A: "bg-[#0E5A3C] text-white", B: "bg-[#DCF5E5] text-[#0B5A33]", C: "bg-[#EEF1ED] text-soft" };

export function FinderJob({ j, log, results, lists, beats, helper }: {
  j: JobView; log: string[]; results: ResultView[]; lists: { id: number; name: string }[]; beats: { id: number; name: string }[];
  helper: { online: number; cba: boolean };
}) {
  useLivePage(j.status === "running" || j.status === "queued", 6000);
  const kept = results.filter((r) => !r.rejected);
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, kept.filter(t.test).length])), [kept]);
  const [tab, setTab] = useState<string>(TABS.find((t) => counts[t.key])?.key ?? "leads");
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [showLog, setShowLog] = useState(false);
  const [target, setTarget] = useState<string>(lists[0] ? String(lists[0].id) : "new");
  const [newName, setNewName] = useState(`Lead Finder: ${j.label}`);
  const [beat, setBeat] = useState(beats[0]?.id ?? 0);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const shown = kept.filter(TABS.find((t) => t.key === tab)!.test)
    .sort((a, b) => (a.priority || "Z").localeCompare(b.priority || "Z") || b.reviews - a.reviews);
  const st = jobState(j, helper.online > 0);
  const addable = shown.filter((r) => !r.leadId);

  const add = () => start(async () => {
    const r = await addResultsAction(j.id, [...sel], target === "new" ? { newList: newName, beatId: beat } : { campaignId: Number(target) });
    if ("error" in r && r.error) { setMsg(r.error); return; }
    if ("added" in r) { setMsg(`${r.added} added${r.skipped ? `, ${r.skipped} already in your lists (linked)` : ""}.`); setSel(new Set()); router.refresh(); }
  });
  const exportXlsx = () => {
    const ws = XLSX.utils.json_to_sheet(kept.map((r) => ({
      Name: r.name, Sector: SECTOR_LABEL[r.sector] ?? r.sector, Category: r.category, Address: r.address, Phone: r.phone, Website: r.website,
      "Google reviews": r.reviews || "", Priority: r.priority, "Size signal": r.sizeReason, "CBA": r.cbaStatus, "CBA match": r.cbaMatch,
      "Directory": r.dir ? (r.dir.verdict === "none" ? "Not in directory" : `${r.dir.verdict}: ${r.dir.name} ${r.dir.code}`) : "", "Google Maps": r.url,
    })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Leads");
    XLSX.writeFile(wb, `Leads ${j.label.replace(/[\\/:*?"<>|]+/g, " ")}.xlsx`);
  };

  return (
    <div className="flex flex-col gap-4 px-5 pb-28 lg:max-w-4xl lg:px-0">
      <section className="card flex flex-col gap-3 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`rounded-md px-2 py-0.5 text-[12px] font-semibold ${TONE[st.tone]}`}>{st.label}</span>
          <span className="text-[12px] text-muted">{j.params.sectors.map((s) => SECTOR_LABEL[s] ?? s).join(", ")} · {j.params.radius} m · {MODE_LABEL[j.params.mode]?.split(":")[0]}</span>
        </div>
        <JobProgress j={j} />
        {j.message ? <p className="text-[13px] text-soft">{j.message}</p> : null}
        {j.status === "running" && !j.helperOnline ? <p className="text-[12px] text-[#7A4D00]">The PC running this went quiet. It continues from where it stopped when that PC, or any connected one, is back.</p> : null}
        {j.cbaPending ? <p className="text-[12px] text-[#7A4D00]">CBA wasn't reachable. The check runs by itself when a helper on the EOBI network is on{helper.cba ? " (one is on now)" : ""}. Meanwhile, results are checked against the region directory.</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <JobControls j={j} />
          <div className="flex gap-2">
            {kept.length ? <button onClick={exportXlsx} className="btn btn-ghost min-h-9 gap-1.5 px-3 text-[13px]"><Icon name="download" size={14} />Excel</button> : null}
            {log.length ? <button onClick={() => setShowLog(!showLog)} className="btn btn-ghost min-h-9 px-3 text-[13px]">{showLog ? "Hide log" : "Log"}</button> : null}
          </div>
        </div>
        {showLog ? <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-[#10231A] p-2.5 text-[11px] leading-relaxed text-[#CDE5D7]">{log.slice(-120).join("\n")}</pre> : null}
      </section>

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => { setTab(t.key); setSel(new Set()); }} className={`chip shrink-0 ${tab === t.key ? "chip-on" : ""}`}>{t.label} · {counts[t.key]}</button>
        ))}
      </div>
      {!shown.length ? <div className="card p-6 text-center text-[13px] text-muted">{j.status === "running" || j.status === "queued" ? "Results appear here as the search finds them." : "Nothing here."}</div> : (
        <div className="card overflow-hidden">
          <label className="flex items-center gap-3 border-b border-line bg-paper px-3.5 py-2 text-[12px] font-semibold text-soft">
            <input type="checkbox" className="h-4 w-4 accent-[#0E5A3C]" checked={addable.length > 0 && addable.every((r) => sel.has(r.id))}
              onChange={(e) => setSel(e.target.checked ? new Set(addable.map((r) => r.id)) : new Set())} />
            Select all {addable.length} not yet added
          </label>
          {shown.map((r) => (
            <div key={r.id} className="flex items-start gap-3 border-b border-[#F1F3F0] px-3.5 py-2.5 last:border-0">
              <input type="checkbox" disabled={!!r.leadId} className="mt-1 h-4 w-4 shrink-0 accent-[#0E5A3C]" checked={sel.has(r.id)}
                onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5">
                  {r.priority ? <span className={`shrink-0 rounded px-1.5 text-[10px] font-bold ${PRIO[r.priority] ?? PRIO.C}`} title={r.sizeReason}>{r.priority}</span> : null}
                  <a href={r.url || undefined} target="_blank" rel="noreferrer" className="truncate text-[14px] font-semibold hover:underline">{r.name}</a>
                </span>
                <span className="block truncate text-[12px] text-muted">{[r.category, r.address].filter(Boolean).join(" · ")}</span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                  {r.cbaStatus ? <span className={`rounded px-1.5 py-px font-semibold ${cbaTone(r.cbaStatus)}`}>CBA: {r.cbaStatus}</span>
                    : r.dir ? <span className={`rounded px-1.5 py-px font-semibold ${r.dir.verdict === "none" ? "bg-[#FFE4DE] text-[#9A2A1C]" : r.dir.verdict === "match" ? "bg-[#DCF5E5] text-[#0B5A33]" : "bg-[#FFF1D6] text-[#7A4300]"}`}>Directory: {r.dir.verdict === "none" ? "not listed" : r.dir.verdict === "match" ? "listed" : "similar name"}</span> : null}
                  {r.cbaMatch ? <span className="text-muted">{r.cbaMatch}</span> : r.dir && r.dir.verdict !== "none" ? <span className="text-muted">{r.dir.name} {r.dir.code}</span> : null}
                  {r.reviews ? <span className="text-muted">{r.reviews} reviews</span> : null}
                  {r.phone ? <a href={`tel:${r.phone}`} className="text-brand">{r.phone}</a> : null}
                  {r.leadId ? <Link href={`/leads/${r.leadId}`} className="font-semibold text-brand">In your list ›</Link> : null}
                </span>
              </span>
            </div>
          ))}
        </div>
      )}

      {sel.size ? (
        <div className="fixed inset-x-0 bottom-[72px] z-30 px-4 lg:bottom-6 lg:left-auto lg:right-8 lg:w-[460px] lg:px-0">
          <div className="flex flex-col gap-2 rounded-2xl bg-[#10231A] p-3 text-white shadow-xl">
            <span className="text-[13px] font-semibold">Add {sel.size} to a list</span>
            <div className="flex flex-wrap gap-2">
              <select className="input min-w-0 flex-1 text-ink" value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="new">New list…</option>
                {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
              {target === "new" ? <input className="input min-w-0 flex-[2] text-ink" value={newName} onChange={(e) => setNewName(e.target.value)} /> : null}
              {target === "new" && beats.length > 1 ? <select className="input text-ink" value={beat} onChange={(e) => setBeat(Number(e.target.value))}>{beats.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select> : null}
            </div>
            <div className="flex gap-2">
              <button onClick={() => setSel(new Set())} className="btn min-h-10 flex-1 bg-white/10 text-white">Cancel</button>
              <button onClick={add} disabled={pending} className="btn min-h-10 flex-[2] bg-[#25D366] text-[#073B1F]">{pending ? "Adding…" : "Add to list"}</button>
            </div>
          </div>
        </div>
      ) : msg ? <p className="rounded-xl bg-[#EEF9F1] px-3 py-2 text-[13px] font-medium text-[#0B5A33]">{msg}</p> : null}
    </div>
  );
}
