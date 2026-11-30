"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import * as XLSX from "xlsx";
import { Icon } from "./Icon";
import { STATUSES } from "@/lib/constants";
import { findDuplicates, importCampaign, type ImportRow } from "@/app/import/actions";
import type { FieldDef } from "@/db/schema";

type Grid = { headers: string[]; rows: string[][]; sections: string[] };

const TARGETS = [
  { key: "name", label: "Name" },
  { key: "address", label: "Address" },
  { key: "location", label: "Building / market" },
  { key: "area", label: "Area / region" },
  { key: "category", label: "Category" },
  { key: "contactPerson", label: "Contact person" },
  { key: "phones", label: "Phone" },
  { key: "insuredPersons", label: "Insured persons" },
  { key: "eobiNo", label: "EOBI reg. no." },
  { key: "status", label: "Status" },
  { key: "note", label: "First timeline note" },
  { key: "rowNumber", label: "Row number (#)" },
  { key: "new", label: "+ New field" },
  { key: "skip", label: "Don't import" },
];

const SYNONYMS: [RegExp, string][] = [
  [/^(#|s\.?\s*no\.?|sr\.?\s*no\.?|serial)$/i, "rowNumber"],
  [/(hospital|business|establishment|firm|company|employer|unit)\s*name|^name$|^business$|^m\/s$/i, "name"],
  [/address/i, "address"],
  [/building|plaza|market|tower|mall/i, "location"],
  [/region|area|sector|locality|town/i, "area"],
  [/category|type|nature/i, "category"],
  [/contact\s*(person|name)|owner|manager/i, "contactPerson"],
  [/phone|mobile|cell|contact\s*no|tel/i, "phones"],
  [/^ips?$|insured|employees|staff|workers/i, "insuredPersons"],
  [/eobi\s*(no|number|reg)|registration\s*no|reg\.?\s*no/i, "eobiNo"],
  [/status/i, "status"],
  [/remark|note|comment/i, "note"],
];

function guessTarget(h: string): string {
  for (const [re, t] of SYNONYMS) if (re.test(h.trim())) return t;
  return h.trim() ? "new" : "skip";
}

function guessStatus(v: string): string {
  const s = v.trim().toLowerCase();
  if (!s) return "not_visited";
  if (/not\s*reg|un-?reg/.test(s)) return "not_visited";
  if (/uncertain|verify|unknown|doubt/.test(s)) return "needs_verification";
  if (/default/.test(s)) return "defaulter";
  if (/registered|reg\.?$/.test(s)) return "registered";
  if (/show\s*cause/.test(s)) return "showcause";
  return STATUSES.find((x) => x.label.toLowerCase() === s)?.key ?? "not_visited";
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "field";

/** "852, Block B, Faisal Town, Lahore" → "Faisal Town" */
function areaFromAddress(a: string): string {
  const parts = a.split(",").map((p) => p.trim()).filter(Boolean).filter((p) => !/^(lahore|pakistan|punjab)\.?$/i.test(p));
  const last = parts[parts.length - 1] ?? "";
  return /^\W*\d/.test(last) && parts.length > 1 ? parts[parts.length - 2] : last;
}

function gridFromRows(raw: string[][]): Grid {
  const rows = raw.map((r) => r.map((c) => (c ?? "").toString().trim()));
  const hi = rows.findIndex((r) => r.filter(Boolean).length >= 2);
  if (hi < 0) return { headers: [], rows: [], sections: [] };
  const headers = rows[hi];
  const body = rows.slice(hi + 1).filter((r) => r.some(Boolean));
  return { headers, rows: body, sections: body.map(() => "") };
}

/** Pasted tables (e.g. copied from a doc): lines without tabs are section headings → building. */
function gridFromPaste(text: string): Grid {
  const lines = text.split(/\r?\n/);
  let headers: string[] = [];
  const rows: string[][] = [];
  const sections: string[] = [];
  let section = "";
  for (const line of lines) {
    if (!line.trim()) continue;
    if (!line.includes("\t")) { section = line.trim().replace(/\s*\(\d+\)\s*$/, ""); continue; }
    const cells = line.split("\t").map((c) => c.trim());
    if (!headers.length) { headers = cells; continue; }
    if (cells.join("|").toLowerCase() === headers.join("|").toLowerCase()) continue; // repeated header row
    rows.push(cells);
    sections.push(section);
  }
  return { headers, rows, sections };
}

export function ImportWizard({ beats }: { beats: { id: number; name: string }[] }) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [fileName, setFileName] = useState("");
  const [book, setBook] = useState<XLSX.WorkBook | null>(null);
  const [sheet, setSheet] = useState("");
  const [grid, setGrid] = useState<Grid | null>(null);
  const [paste, setPaste] = useState("");
  const [targets, setTargets] = useState<string[]>([]);
  const [campaign, setCampaign] = useState("");
  const [beatId, setBeatId] = useState(beats[0]?.id ?? 0);
  const [statusMap, setStatusMap] = useState<Record<string, string>>({});
  const [dupes, setDupes] = useState<string[]>([]);
  const [skipDupes, setSkipDupes] = useState(true);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const [done, setDone] = useState<{ campaignId: number; count: number } | null>(null);

  const loadGrid = (g: Grid, name: string) => {
    if (!g.headers.length || !g.rows.length) { setErr("Couldn't find a table with a header row in that."); return; }
    setErr("");
    setGrid(g);
    setTargets(g.headers.map((h, i) => {
      const t = guessTarget(h);
      // only the first column claiming a core field keeps it
      return g.headers.slice(0, i).some((p) => guessTarget(p) === t && t !== "new" && t !== "skip") ? "new" : t;
    }));
    setCampaign(name.replace(/\.(xlsx|xls|csv)$/i, "").replace(/[_-]+/g, " ").trim() || "New list");
    setStep(2);
  };

  const onFile = async (f?: File) => {
    if (!f) return;
    setFileName(f.name);
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array", cellDates: false });
    setBook(wb);
    const first = wb.SheetNames[0];
    setSheet(first);
    loadGrid(gridFromRows(XLSX.utils.sheet_to_json<string[]>(wb.Sheets[first], { header: 1, raw: false, defval: "" })), f.name);
  };

  const statusCol = targets.indexOf("status");
  const statusValues = useMemo(() => {
    if (!grid || statusCol < 0) return [];
    const m = new Map<string, number>();
    grid.rows.forEach((r) => { const v = (r[statusCol] ?? "").trim(); m.set(v, (m.get(v) ?? 0) + 1); });
    return [...m.entries()];
  }, [grid, statusCol]);

  const effectiveStatus = (v: string) => statusMap[v] ?? guessStatus(v);

  const build = (): { rows: ImportRow[]; fieldDefs: FieldDef[]; columns: { header: string; target: string }[] } => {
    const g = grid!;
    const fieldDefs: FieldDef[] = [];
    const colTarget = targets.map((t, i) => {
      if (t !== "new") return t;
      const header = g.headers[i] || `Column ${i + 1}`;
      let key = slug(header);
      while (fieldDefs.some((f) => f.key === key)) key += "_2";
      const sample = g.rows.map((r) => r[i]).filter(Boolean).slice(0, 20);
      const type: FieldDef["type"] = sample.length && sample.every((s) => /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/.test(s)) ? "date" : sample.length && sample.every((s) => /^[\d,.]+$/.test(s)) ? "number" : "text";
      fieldDefs.push({ key, label: header, type });
      return `extra.${key}`;
    });
    const hasArea = colTarget.includes("area");
    const rows: ImportRow[] = g.rows.map((r, idx) => {
      const o: ImportRow = { name: "", address: "", location: g.sections[idx] ?? "", area: "", category: "", contactPerson: "", phones: "", insuredPersons: null, eobiNo: "", status: "not_visited", note: "", rowIndex: idx + 1, extra: {} };
      colTarget.forEach((t, i) => {
        const v = (r[i] ?? "").trim();
        if (!v || t === "skip") return;
        if (t === "rowNumber") o.rowIndex = Number(v) || o.rowIndex;
        else if (t.startsWith("extra.")) o.extra[t.slice(6)] = v;
        else if (t === "insuredPersons") o.insuredPersons = Number(v.replace(/[^\d]/g, "")) || null;
        else if (t === "status") o.status = effectiveStatus(v);
        else if (t === "note") o.note = v;
        else if (t === "location") o.location = v;
        else (o as unknown as Record<string, string>)[t] = v;
      });
      if (statusCol >= 0 && !(r[statusCol] ?? "").trim()) o.status = effectiveStatus("");
      if (!hasArea && o.address) o.area = areaFromAddress(o.address);
      return o;
    });
    return { rows, fieldDefs, columns: g.headers.map((h, i) => ({ header: h || `Column ${i + 1}`, target: colTarget[i] })) };
  };

  const toReview = () => start(async () => {
    setErr("");
    if (!targets.includes("name")) { setErr("Pick which column is the business name."); return; }
    const { rows } = build();
    setDupes(await findDuplicates(beatId, rows.map((r) => r.name)));
    setStep(3);
  });

  const doImport = () => start(async () => {
    const b = build();
    const r = await importCampaign({ beatId, name: campaign, sourceFile: fileName || "Pasted table", fieldDefs: b.fieldDefs, columns: b.columns, rows: b.rows, skipNames: skipDupes ? dupes : [] });
    if (r.error) setErr(r.error); else { setDone({ campaignId: r.campaignId!, count: r.count! }); setStep(4); }
  });

  const matched = targets.filter((t) => t !== "skip" && t !== "new").length;
  const stepLabel = ["Upload", "Match columns", "Review"];

  return (
    <div className="flex flex-col gap-3 px-4">
      <div className="grid grid-cols-3 gap-1.5 px-1">
        {stepLabel.map((s, i) => (
          <span key={s} className="flex flex-col gap-1.5">
            <span className={`h-1 rounded ${i < step ? "bg-brand" : "bg-[#D3D8D2]"}`} />
            <span className={`text-[11px] ${i + 1 === step ? "font-bold text-ink" : i < step ? "font-semibold text-brand" : "text-muted"}`}>{i + 1} · {s}</span>
          </span>
        ))}
      </div>

      {step === 1 ? (
        <>
          <label className="card flex cursor-pointer flex-col items-center gap-2 border-dashed p-6 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-tint text-brand"><Icon name="upload" /></span>
            <span className="text-[15px] font-semibold">Choose an Excel or CSV file</span>
            <span className="text-[12px] text-muted">.xlsx, .xls or .csv. Columns can differ from list to list.</span>
            <input type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
          <div className="card flex flex-col gap-2 p-3.5">
            <span className="text-[14px] font-semibold">Or paste a table from a doc</span>
            <span className="text-[12px] text-muted">Select the tables in your doc (headings included), copy, and paste here. Headings like “Al Hafeez Heights (83)” become the building.</span>
            <textarea className="input font-mono text-[12px]" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste here…" />
            <button className="btn btn-ghost" disabled={!paste.trim()} onClick={() => { setFileName(""); loadGrid(gridFromPaste(paste), "Pasted list"); }}>Use pasted table</button>
          </div>
        </>
      ) : null}

      {step === 2 && grid ? (
        <>
          <div className="card flex flex-col gap-3 p-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-tint text-brand"><Icon name="list" size={18} /></span>
              <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-semibold">{fileName || "Pasted table"}</span><span className="block text-[12px] text-muted">{grid.rows.length} rows{grid.sections.some(Boolean) ? ` · ${new Set(grid.sections.filter(Boolean)).size} buildings` : ""}</span></span>
            </div>
            {book && book.SheetNames.length > 1 ? (
              <label className="flex flex-col gap-1"><span className="label">Sheet</span>
                <select className="input" value={sheet} onChange={(e) => { setSheet(e.target.value); loadGrid(gridFromRows(XLSX.utils.sheet_to_json<string[]>(book.Sheets[e.target.value], { header: 1, raw: false, defval: "" })), fileName); }}>
                  {book.SheetNames.map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1"><span className="label">List name</span><input className="input" value={campaign} onChange={(e) => setCampaign(e.target.value)} /></label>
              <label className="flex flex-col gap-1"><span className="label">Beat</span><select className="input" value={beatId} onChange={(e) => setBeatId(Number(e.target.value))}>{beats.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
            </div>
          </div>

          <div className="flex items-baseline justify-between px-1"><span className="label">Your column → app field</span><span className="text-[12px] font-semibold text-brand">{matched} matched</span></div>
          <div className="card overflow-hidden">
            {grid.headers.map((h, i) => (
              <div key={i} className="flex items-center gap-2 border-b border-[#F1F3F0] px-3.5 py-2 last:border-0">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{h || `Column ${i + 1}`}</span>
                  <span className="block truncate text-[11px] text-muted">{grid.rows.map((r) => r[i]).filter(Boolean).slice(0, 2).join(" · ") || "empty"}</span>
                </span>
                <Icon name="chevron" size={14} className="-rotate-90 text-[#9AA39C]" />
                <select value={targets[i]} onChange={(e) => setTargets(targets.map((t, j) => (j === i ? e.target.value : t)))} className={`h-9 max-w-[48%] rounded-lg px-2 text-[12px] font-semibold outline-none ${targets[i] === "skip" ? "bg-[#F1F3F0] text-muted" : targets[i] === "new" ? "bg-[#E9E4F8] text-[#4B2FA0]" : "bg-brand-tint text-brand"}`}>
                  {TARGETS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                </select>
              </div>
            ))}
          </div>

          {statusValues.length ? (
            <div className="card flex flex-col gap-2 p-3.5">
              <span className="label">Status values</span>
              {statusValues.map(([v, n]) => (
                <div key={v} className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="min-w-0 truncate">“{v || "(blank)"}” <span className="text-muted">({n})</span></span>
                  <select className="h-9 rounded-lg bg-paper px-2 text-[12px] font-semibold" value={effectiveStatus(v)} onChange={(e) => setStatusMap({ ...statusMap, [v]: e.target.value })}>
                    {STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </select>
                </div>
              ))}
            </div>
          ) : null}
          {!targets.includes("area") ? <p className="px-1 text-[12px] text-muted">No area column: the area will be read from each address (e.g. “Faisal Town”).</p> : null}
          {err ? <p className="text-[13px] font-medium text-red-700">{err}</p> : null}
          <div className="flex gap-2"><button className="btn btn-ghost" onClick={() => setStep(1)}>Back</button><button className="btn btn-primary flex-1" disabled={pending} onClick={toReview}>{pending ? "Checking…" : "Continue to review"}</button></div>
        </>
      ) : null}

      {step === 3 && grid ? (
        <>
          <div className="card flex flex-col gap-1 p-4">
            <span className="font-display text-[28px] font-semibold">{grid.rows.length - (skipDupes ? dupes.length : 0)}</span>
            <span className="text-[13px] text-muted">businesses will be added to <b className="text-ink">{campaign}</b></span>
          </div>
          {dupes.length ? (
            <div className="flex flex-col gap-2 rounded-[14px] border border-[#F3D9A6] bg-[#FFF6E6] p-3.5">
              <span className="text-[13px] font-semibold text-[#5A3B0A]">{dupes.length} already in this beat</span>
              <span className="text-[12px] text-[#6B4A12]">{dupes.slice(0, 6).join(", ")}{dupes.length > 6 ? "…" : ""}</span>
              <div className="flex gap-2">
                <button className={`chip ${skipDupes ? "chip-on" : ""}`} onClick={() => setSkipDupes(true)}>Skip them</button>
                <button className={`chip ${!skipDupes ? "chip-on" : ""}`} onClick={() => setSkipDupes(false)}>Import anyway</button>
              </div>
            </div>
          ) : null}
          <div className="card overflow-hidden">
            {build().rows.slice(0, 6).map((r, i) => (
              <div key={i} className="border-b border-[#F1F3F0] px-3.5 py-2 last:border-0">
                <div className="truncate text-[13px] font-semibold">{r.name || <span className="text-red-700">(no name, will be skipped)</span>}</div>
                <div className="truncate text-[11px] text-muted">{[r.location, r.area, r.address].filter(Boolean).join(" · ")}</div>
              </div>
            ))}
            <div className="px-3.5 py-2 text-[11px] text-muted">First 6 rows shown</div>
          </div>
          {err ? <p className="text-[13px] font-medium text-red-700">{err}</p> : null}
          <div className="flex gap-2"><button className="btn btn-ghost" onClick={() => setStep(2)}>Back</button><button className="btn btn-primary flex-1" disabled={pending} onClick={doImport}>{pending ? "Importing…" : "Import list"}</button></div>
        </>
      ) : null}

      {step === 4 && done ? (
        <div className="card flex flex-col items-center gap-3 p-6 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-white"><Icon name="check" size={28} strokeWidth={3} /></span>
          <span className="font-display text-xl font-semibold">{done.count} businesses imported</span>
          <Link href={`/leads?c=${done.campaignId}`} className="btn btn-primary w-full">Open the list</Link>
        </div>
      ) : null}
    </div>
  );
}
