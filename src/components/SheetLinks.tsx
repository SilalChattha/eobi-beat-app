"use client";
import { useState } from "react";
import * as XLSX from "xlsx";
import { Icon } from "./Icon";
import { gridOf, isMapLink, mapLinkOf } from "@/lib/sheet";
import { sheetLinksAction } from "@/app/near/actions";
import type { SheetLink } from "@/lib/geo";

type Count = { rows: number; matched: number; positioned: number; shortLinks: number; pinnedAlready: number; unmatched: number };
const add = (a: Count, b: Count): Count => ({ rows: a.rows + b.rows, matched: a.matched + b.matched, positioned: a.positioned + b.positioned, shortLinks: a.shortLinks + b.shortLinks, pinnedAlready: a.pinnedAlready + b.pinnedAlready, unmatched: a.unmatched + b.unmatched });
const ZERO: Count = { rows: 0, matched: 0, positioned: 0, shortLinks: 0, pinnedAlready: 0, unmatched: 0 };

/**
 * Map links from a list's original sheet, added to the businesses already in the app. Not an import: only
 * the link and the position are saved; names, statuses and everything else edited since stay as they are.
 * The sheet is read on the phone; only the rows' links (and enough text to recognise each business) are sent.
 */
export function SheetLinks({ lists, current, onDone }: { lists: { id: number; name: string }[]; current: number; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(current || lists[0]?.id || 0);
  const [file, setFile] = useState("");
  const [items, setItems] = useState<SheetLink[] | null>(null);
  const [header, setHeader] = useState("");
  const [preview, setPreview] = useState<Count | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [done, setDone] = useState<Count | null>(null);

  const send = async (its: SheetLink[], save: boolean) => {
    let total = ZERO;
    for (let i = 0; i < its.length; i += 400) {
      const r = await sheetLinksAction(list, header, its.slice(i, i + 400), save);
      if ("error" in r && r.error) throw new Error(r.error);
      total = add(total, r as Count);
    }
    return total;
  };

  const read = async (f?: File) => {
    if (!f) return;
    setErr(""); setPreview(null); setItems(null); setDone(null); setFile(f.name); setBusy("Reading the sheet…");
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array", cellDates: false });
      // the sheet with the most map links
      let best: { its: SheetLink[]; head: string } = { its: [], head: "" };
      for (const name of wb.SheetNames) {
        const g = gridOf(wb.Sheets[name]);
        const perCol = new Map<number, number>();
        // the business-name column, to match by name when rows have moved
        const nameCol = Math.max(0, g.headers.findIndex((h) => /name|business|establishment|company|firm|title/i.test(h) && !/owner|contact|person|father/i.test(h)));
        const its: SheetLink[] = [];
        g.rows.forEach((row, idx) => {
          const link = mapLinkOf(row, g.links[idx] ?? []);
          if (!link) return;
          const col = (g.links[idx] ?? []).findIndex((l) => l && isMapLink(l));
          const c = col >= 0 ? col : row.findIndex((v) => isMapLink(v));
          perCol.set(c, (perCol.get(c) ?? 0) + 1);
          its.push({ i: idx + 1, link, name: (row[nameCol] ?? "").slice(0, 200), text: row.filter((v) => v && !isMapLink(v)).join(" ").slice(0, 300) });
        });
        if (its.length > best.its.length) {
          const col = [...perCol.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
          best = { its, head: col >= 0 ? g.headers[col] ?? "" : "" };
        }
      }
      if (!best.its.length) { setErr("No map links found in this file. If the links show as \"open\", make sure it's the original .xlsx (a CSV or copy-paste drops the link behind the text)."); setBusy(""); return; }
      setItems(best.its); setHeader(best.head);
      setBusy("Matching to your businesses…");
      setPreview(await send(best.its, false));
    } catch (e) { setErr((e as Error).message || "Couldn't read that file."); }
    setBusy("");
  };

  const save = async () => {
    if (!items) return;
    setBusy("Adding the links…"); setErr("");
    try { setDone(await send(items, true)); setPreview(null); onDone(); }
    catch (e) { setErr((e as Error).message); }
    setBusy("");
  };

  if (!lists.length) return null;
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="flex items-center gap-2.5 rounded-2xl border border-line bg-white px-3.5 py-3 text-left active:bg-paper">
        <Icon name="upload" size={18} className="shrink-0 text-brand" />
        <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold">Add map links from a list&apos;s sheet</span><span className="block text-[12px] text-muted">For sheets with a Google Maps link per business (like the &ldquo;open&rdquo; cells). Your edits aren&apos;t touched.</span></span>
        <Icon name="chevron" size={14} className="shrink-0 -rotate-90 text-muted" />
      </button>
    );
  }
  return (
    <div className="card flex flex-col gap-2.5 p-3.5">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 text-[15px] font-semibold">Add map links from a list&apos;s sheet</span>
        <button onClick={() => setOpen(false)} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-full text-muted"><Icon name="x" size={16} /></button>
      </div>
      <p className="text-[12px] text-soft">Not an import: each row&apos;s map link is matched to the business already in the app (by row, then by name), and only its link and position are saved. Names, statuses, notes and letters stay exactly as you&apos;ve edited them.</p>
      <label className="flex flex-col gap-1">
        <span className="label">Which list is this sheet</span>
        <select className="input min-h-11" value={list} onChange={(e) => { setList(Number(e.target.value)); setPreview(null); setItems(null); setDone(null); }}>
          {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      <label className="btn btn-ghost min-h-11 cursor-pointer gap-1.5">
        <Icon name="upload" size={16} />{file ? `Choose another file (${file})` : "Choose the sheet (.xlsx)"}
        <input type="file" accept=".xlsx,.xls,.xlsm,.ods,.csv" className="hidden" onChange={(e) => { read(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {busy ? <span className="text-[13px] text-muted">{busy}</span> : null}
      {err ? <p className="rounded-xl bg-[#FDECEC] px-3 py-2 text-[13px] text-[#9A2A1C]">{err}</p> : null}
      {preview ? (
        <div className="flex flex-col gap-2 rounded-xl bg-paper p-3 text-[13px]">
          <span className="font-semibold">{preview.matched.toLocaleString()} of {preview.rows.toLocaleString()} links match businesses in this list{header ? ` (column “${header}”)` : ""}</span>
          <ul className="flex flex-col gap-0.5 text-soft">
            {preview.positioned ? <li>{preview.positioned.toLocaleString()} placed exactly straight away</li> : null}
            {preview.shortLinks ? <li>{preview.shortLinks.toLocaleString()} are short share links; the app opens each to find its spot (a few minutes)</li> : null}
            {preview.pinnedAlready ? <li>{preview.pinnedAlready.toLocaleString()} already pinned by you: their pins are kept</li> : null}
            {preview.unmatched ? <li>{preview.unmatched.toLocaleString()} rows matched no business (deleted, or renamed beyond recognition): skipped</li> : null}
          </ul>
          {preview.matched ? <button onClick={save} disabled={!!busy} className="btn btn-primary min-h-11">Add {preview.matched.toLocaleString()} links</button> : null}
        </div>
      ) : null}
      {done ? <p className="rounded-xl bg-[#E3F1E7] px-3 py-2 text-[13px] text-[#1F6B3A]">Added {done.matched.toLocaleString()} links.{done.shortLinks ? " Placing the rest from their share links now — keep this screen open." : ""}</p> : null}
    </div>
  );
}
