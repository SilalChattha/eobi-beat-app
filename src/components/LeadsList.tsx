"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Icon } from "./Icon";
import { StatusPill } from "./ui";
import { CampaignTitle } from "./CampaignTitle";
import { BulkFlags } from "./BulkFlags";
import { nextLetter, type NoticeLite } from "@/lib/letters";
import { letterOf } from "@/lib/constants";
import { daysBetween, niceDate } from "@/lib/dates";

const TITLES: Record<string, string> = { due: "Letters due", unseen: "New from team", followup: "Follow-ups due" };
const COLS = "lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_150px_120px_90px]";
const COLS_SEL = "lg:grid-cols-[24px_minmax(0,2.2fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_150px_120px_90px]";

type Row = {
  id: number; name: string; address: string; location: string; area: string; phones: string; status: string;
  nextFollowUp: string | null; campaignId: number | null; contactPerson: string; eobiNo: string; rowIndex: number;
  starred: boolean; resolved: boolean; planB: boolean;
};

const FILTERS: { key: string; label: string }[] = [
  { key: "all", label: "All" },
  { key: "starred", label: "★ Starred" },
  { key: "planb", label: "Plan B" },
  { key: "due", label: "Letter due" },
  { key: "unseen", label: "New from team" },
  { key: "followup", label: "Follow-up due" },
  { key: "not_visited", label: "Not visited" },
  { key: "letters", label: "Letters" },
  { key: "showcause", label: "Show cause" },
  { key: "needs_verification", label: "Verify" },
  { key: "registered", label: "Registered" },
  { key: "resolved", label: "Resolved" },
];

export function LeadsList({ leads, notices, unseen, campaigns, campaignId, initialQ, initialFilter, today }: {
  leads: Row[]; notices: (NoticeLite & { leadId: number })[]; unseen: number[]; campaigns: { id: number; name: string }[];
  campaignId: number | null; initialQ: string; initialFilter: string; today: string;
}) {
  const [q, setQ] = useState(initialQ);
  const [filter, setFilter] = useState(initialFilter);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [limit, setLimit] = useState(250);

  const byLead = useMemo(() => {
    const m = new Map<number, NoticeLite[]>();
    notices.forEach((n) => { if (!m.has(n.leadId)) m.set(n.leadId, []); m.get(n.leadId)!.push(n); });
    return m;
  }, [notices]);
  const unseenSet = useMemo(() => new Set(unseen), [unseen]);

  const enriched = useMemo(() => leads.map((l) => {
    const ns = byLead.get(l.id) ?? [];
    const nx = l.resolved ? { type: null } : nextLetter(ns, l.status);
    const last = ns.filter((n) => !n.voided).sort((a, b) => b.issueDate.localeCompare(a.issueDate))[0];
    // "due" = a letter went out a week or more ago and nothing has followed it
    const letterDue = !l.resolved && !!nx.type && !!last && daysBetween(last.issueDate, today) >= 7;
    return { ...l, next: nx.type, refs: ns.map((n) => n.refNo).join(" "), letterDue, unseen: unseenSet.has(l.id) };
  }), [leads, byLead, unseenSet, today]);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const digits = term.replace(/\D/g, "");
    return enriched.filter((l) => {
      if (term) {
        const hay = `${l.name} ${l.address} ${l.location} ${l.area} ${l.contactPerson} ${l.eobiNo}`.toLowerCase();
        const hit = hay.includes(term) || (digits.length >= 3 && (l.phones.replace(/\D/g, "").includes(digits) || l.refs.split(" ").includes(digits)));
        if (!hit) return false;
      }
      // resolved businesses only appear under the Resolved filter (or when searched for)
      if (filter === "resolved") return l.resolved;
      if (l.resolved && !term) return false;
      switch (filter) {
        case "starred": return l.starred;
        case "planb": return l.planB;
        case "due": return l.letterDue;
        case "unseen": return l.unseen;
        case "followup": return !!l.nextFollowUp && l.nextFollowUp <= today;
        case "letters": return ["letter1", "reminder1", "final"].includes(l.status);
        case "registered": return ["registered", "reg_in_progress"].includes(l.status);
        case "all": return true;
        default: return l.status === filter;
      }
    }).sort((a, b) => a.location.localeCompare(b.location) || a.rowIndex - b.rowIndex || a.name.localeCompare(b.name));
  }, [enriched, q, filter, today]);

  const groupAll = useMemo(() => {
    const g = new Map<string, typeof shown>();
    shown.forEach((l) => { const k = l.location || l.area || "Other"; if (!g.has(k)) g.set(k, []); g.get(k)!.push(l); });
    return g;
  }, [shown]);

  const groups = useMemo(() => {
    const g = new Map<string, typeof shown>();
    shown.slice(0, limit).forEach((l) => {
      const k = l.location || l.area || "Other";
      if (!g.has(k)) g.set(k, []);
      g.get(k)!.push(l);
    });
    return [...g.entries()];
  }, [shown, limit]);

  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allIn = (rows: { id: number }[]) => rows.length > 0 && rows.every((r) => sel.has(r.id));
  /** Select every row given, or clear them if they're all already selected. */
  const toggleMany = (rows: { id: number }[]) => setSel((s) => {
    const n = new Set(s);
    if (rows.every((r) => n.has(r.id))) rows.forEach((r) => n.delete(r.id)); else rows.forEach((r) => n.add(r.id));
    return n;
  });
  const allShownSelected = allIn(shown);
  const picked = enriched.filter((l) => sel.has(l.id));
  const tally: Record<string, number> = {};
  picked.forEach((p) => { const k = p.next ? letterOf(p.next).label : "Nothing due"; tally[k] = (tally[k] ?? 0) + 1; });

  return (
    <div>
      <div className="sticky top-0 z-20 flex flex-col gap-3 bg-paper px-5 pb-3 pt-4 lg:px-0">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <Link href="/leads" className="flex items-center gap-1 text-[13px] font-semibold text-brand"><Icon name="back" size={16} />Lists</Link>
            {campaignId && campaigns.find((c) => c.id === campaignId) ? (
              <CampaignTitle key={campaignId} id={campaignId} name={campaigns.find((c) => c.id === campaignId)!.name} />
            ) : (
              <h1 className="font-display truncate text-2xl font-semibold lg:text-[28px]">{initialQ ? "Search results" : TITLES[initialFilter] ?? "All businesses"}</h1>
            )}
          </div>
          <div className="flex gap-2">
            {campaignId ? <a href={`/api/export?campaignId=${campaignId}`} className="btn btn-ghost min-h-10 px-3 text-[13px]" aria-label="Export to Excel"><Icon name="download" size={18} /></a> : null}
          </div>
        </div>
        <label className="flex h-11 items-center gap-2.5 rounded-[14px] border border-edge bg-white px-3.5 lg:max-w-md">
          <Icon name="search" size={18} className="text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, phone, building or ref no." className="flex-1 bg-transparent text-[15px] outline-none" />
          {q ? <button onClick={() => setQ("")} aria-label="Clear search"><Icon name="x" size={16} /></button> : null}
        </label>
        <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 lg:mx-0 lg:flex-wrap lg:px-0">
          {FILTERS.map((f) => {
            const count = f.key === "due" ? enriched.filter((l) => l.letterDue).length : f.key === "unseen" ? unseen.length
              : f.key === "starred" ? enriched.filter((l) => l.starred && !l.resolved).length
              : f.key === "planb" ? enriched.filter((l) => l.planB && !l.resolved).length : f.key === "resolved" ? enriched.filter((l) => l.resolved).length : null;
            return (
              <button key={f.key} onClick={() => setFilter(f.key)} className={`chip shrink-0 whitespace-nowrap ${filter === f.key ? "chip-on" : ""}`}>
                {f.label}{count ? ` · ${count}` : ""}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mx-5 mb-2 flex items-center gap-3 rounded-xl border border-line bg-white px-3 py-2 lg:mx-0" style={sel.size ? { borderColor: "#9CC7AE", background: "#F1F8F3" } : undefined}>
        <span className="flex-1 text-[13px] text-soft">{sel.size ? <><b className="text-ink">{sel.size}</b> selected{!allShownSelected ? ` of ${shown.length}` : ""}</> : <>{shown.length} shown</>}</span>
        {shown.length ? <button onClick={() => toggleMany(shown)} className="text-[13px] font-semibold text-brand">{allShownSelected ? "Deselect all" : `Select all ${shown.length}`}</button> : null}
        {sel.size ? <button onClick={() => setSel(new Set())} className="text-[13px] font-semibold text-muted">Clear</button> : null}
      </div>
      <div className="lg:card lg:overflow-hidden">
      <div className={`hidden border-b border-line bg-white px-5 py-2.5 lg:grid ${COLS_SEL} lg:items-center lg:gap-4`}>
        {(
          <button onClick={() => toggleMany(shown)} aria-label={allShownSelected ? "Deselect all shown" : "Select all shown"} className={`flex h-6 w-6 items-center justify-center rounded-[7px] ${allShownSelected ? "bg-brand text-white" : sel.size ? "bg-brand/60 text-white" : "border-2 border-[#B8C0B9]"}`}>
            {allShownSelected ? <Icon name="check" size={14} strokeWidth={3} /> : sel.size ? <span className="h-0.5 w-3 rounded bg-white" /> : null}
          </button>
        )}
        {["Business", "Building / area", "Contact", "Status", "Next letter", "Follow-up"].map((h) => <span key={h} className="label">{h}</span>)}
      </div>
      {groups.map(([name, rows]) => (
        <section key={name}>
          <div className="flex items-center justify-between border-t border-line bg-[#EDF0EB] px-5 py-2 lg:border-t-0 lg:py-1.5">
            <span className="truncate text-[12px] font-bold uppercase tracking-wide text-soft lg:text-[11px]">{name} · {(groupAll.get(name) ?? rows).length}</span>
            <button onClick={() => toggleMany(groupAll.get(name) ?? rows)} className="text-[13px] font-semibold text-brand">{allIn(groupAll.get(name) ?? rows) ? "Deselect" : "Select all"} {(groupAll.get(name) ?? rows).length}</button>
          </div>
          {rows.map((l) => {
            const on = sel.has(l.id);
            const inner = (
              <>
                <span className="min-w-0 flex-1 lg:flex-none">
                  <span className="flex items-center gap-1.5">
                    {l.unseen ? <span className="h-2 w-2 shrink-0 rounded-full bg-[#0F766E]" title="New activity from your team" /> : null}
                    {l.starred ? <Icon name="star" size={14} strokeWidth={2.4} className="shrink-0 fill-[#F59E0B] text-[#D97706]" /> : null}
                    {l.planB ? <span className="shrink-0 rounded bg-[#EDE9FE] px-1.5 py-px text-[10px] font-bold text-[#5B21B6]">PLAN B</span> : null}
                    <span className="truncate text-[15px] font-semibold lg:text-[14px]">{l.name}</span>
                  </span>
                  <span className="block truncate text-[12px] text-muted">{l.address || l.area}</span>
                </span>
                <span className="hidden min-w-0 truncate text-[13px] text-soft lg:block">{[l.location, l.area].filter(Boolean).join(" · ") || "—"}</span>
                <span className="hidden min-w-0 lg:block">
                  <span className="block truncate text-[13px]">{l.contactPerson || <span className="text-muted">—</span>}</span>
                  {l.phones ? <span className="block truncate text-[12px] text-muted">{l.phones}</span> : null}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1 lg:items-start">
                  {l.resolved ? <span className="inline-flex items-center gap-1 rounded-md bg-[#F1F3F0] px-2 py-0.5 text-[11px] font-semibold text-muted"><Icon name="resolve" size={12} />Resolved</span> : <StatusPill status={l.status} />}
                  {l.next ? <span className="text-[11px] text-muted lg:hidden">Next: <b className="font-semibold text-ink">{letterOf(l.next).short}</b></span> : null}
                </span>
                <span className="hidden text-[13px] lg:block">{l.next ? letterOf(l.next).short : <span className="text-muted">—</span>}{l.letterDue ? <span className="ml-1.5 rounded bg-[#FFF1D6] px-1.5 py-px text-[10px] font-bold text-[#7A4300]">DUE</span> : null}</span>
                <span className={`hidden text-[13px] lg:block ${l.nextFollowUp && l.nextFollowUp <= today ? "font-semibold text-[#A3340F]" : "text-soft"}`}>{l.nextFollowUp ? niceDate(l.nextFollowUp) : <span className="text-muted">—</span>}</span>
              </>
            );
            return (
              <div key={l.id} className={`flex w-full items-center gap-1 border-b border-line py-1 pl-2.5 pr-5 lg:grid ${COLS_SEL} lg:gap-4 lg:py-1 lg:pl-5 ${on ? "bg-brand-wash" : "bg-white hover:bg-[#FAFBF9]"}`}>
                <button onClick={() => toggle(l.id)} aria-label={on ? `Deselect ${l.name}` : `Select ${l.name}`} aria-pressed={on} className="flex h-11 w-11 shrink-0 items-center justify-center lg:h-8 lg:w-6">
                  {on ? <span className="flex h-6 w-6 items-center justify-center rounded-[7px] bg-brand text-white"><Icon name="check" size={14} strokeWidth={3} /></span>
                      : <span className={`h-6 w-6 rounded-[7px] border-2 bg-white ${l.next ? "border-[#B8C0B9]" : "border-dashed border-[#CDD3CC]"}`} />}
                </button>
                <Link href={`/leads/${l.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-2 lg:contents">{inner}</Link>
              </div>
            );
          })}
        </section>
      ))}
      </div>
      {shown.length > limit ? <div className="p-4 text-center"><button className="btn btn-ghost" onClick={() => setLimit(limit + 250)}>Show more ({shown.length - limit})</button></div> : null}
      {shown.length === 0 ? <p className="p-8 text-center text-[14px] text-muted">No businesses match.</p> : null}

      {sel.size > 0 ? (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white px-4 pt-3 lg:left-60 lg:pb-3">
          <div className="mx-auto flex max-w-xl flex-col gap-2 lg:max-w-6xl lg:flex-row lg:items-center lg:gap-4 lg:px-6">
            <span className="text-[12px] text-muted lg:flex-1 lg:text-[13px]"><b className="text-ink">{sel.size} selected</b> · {Object.entries(tally).map(([k, v]) => `${v} × ${k}`).join("  ·  ")}</span>
            <div className="flex gap-2">
              <BulkFlags ids={[...sel]} resolvedView={filter === "resolved"} allStarred={picked.every((p) => p.starred)} onDone={() => setSel(new Set())} />
              {picked.some((p) => p.next) ? (
                <Link href={`/notices/new?ids=${[...sel].join(",")}`} className="btn btn-primary flex-1"><Icon name="doc" />Generate {picked.filter((p) => p.next).length} notice{picked.filter((p) => p.next).length === 1 ? "" : "s"}</Link>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
