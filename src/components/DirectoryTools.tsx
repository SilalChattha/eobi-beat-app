"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { niceDate } from "@/lib/dates";
import { checkDirectoryAnywhere } from "@/lib/local/directory";

type Match = { id: number; name: string; mainCode: string; subCode: string; address: string; city: string; ips: number | null; score: number; verdict: "match" | "possible" | "weak"; region: string };
type Region = { id: number; name: string; code: string; active: { total: number; added: number; removed: number; at: string; by: string | null; fileName: string } | null };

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
          {[m.address, m.city].filter(Boolean).join(", ") || "No address"}{m.ips != null ? ` · ${m.ips} IPs` : ""}
        </span>
      </span>
      <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${VERDICT[m.verdict].cls}`}>{VERDICT[m.verdict].label}</span>
    </div>
  );
}

/** Type a business name (or registration number) and see if it's in the region directory. */
export function DirectoryCheck({ hasDirectory, onLive }: { hasDirectory: boolean; onLive?: (name: string) => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ matches: Match[] } | null>(null);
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
      <input className="input text-[16px]" value={q} onChange={(e) => setQ(e.target.value)} placeholder={hasDirectory ? "e.g. Al Habib Property or 1234567" : "Upload a directory first"} disabled={!hasDirectory} autoComplete="off" />
      {q.trim().length >= 3 && res ? (
        <>
          <div className={`rounded-xl px-3.5 py-2.5 text-[14px] font-semibold ${!top ? "bg-[#FFF1EF] text-[#9A2A1C]" : top.verdict === "match" ? "bg-[#EEF9F1] text-[#0B5A33]" : "bg-[#FFF8EA] text-[#7A4D00]"}`}>
            {!top ? "Not in the directory: likely unregistered" : top.verdict === "match" ? `Registered: ${top.name}` : "Not sure: check the closest names below"}
          </div>
          {res.matches.length ? <div className="overflow-hidden rounded-xl border border-line">{res.matches.map((m) => <MatchRow key={m.id} m={m} />)}</div> : null}
          {onLive ? <button onClick={() => onLive(q.trim())} className="self-start text-[13px] font-semibold text-brand">Check live in CBA (office PC) ›</button> : null}
        </>
      ) : busy ? <p className="text-[12px] text-muted">Searching…</p> : null}
    </section>
  );
}

// -------------------------------------------------------------------- upload / update

const FIELDS = [
  { key: "name", label: "Employer name", re: /employer|establishment|name of|^name|firm|business|company/i, need: true },
  { key: "mainCode", label: "Registration / main code", re: /main.?code|reg(istration)?.?(no|#|code)|eobi.?(no|code)|^code$|employer.?code/i },
  { key: "subCode", label: "Sub code", re: /sub.?code/i },
  { key: "address", label: "Address", re: /address|location/i },
  { key: "city", label: "City / district", re: /city|district|tehsil|town/i },
  { key: "ips", label: "IPs", re: /\bips?\b|insured|employees|workers|strength/i },
] as const;
type Key = (typeof FIELDS)[number]["key"];

function findHeader(rows: unknown[][]) {
  for (let i = 0; i < Math.min(20, rows.length); i++) {
    const cells = (rows[i] ?? []).map((c) => String(c ?? "").trim());
    if (cells.filter(Boolean).length >= 2 && cells.some((c) => FIELDS[0].re.test(c))) return i;
  }
  return 0;
}

export function DirectoryUpload({ regions }: { regions: Region[] }) {
  const [region, setRegion] = useState(regions[0]?.id ?? 0);
  const [file, setFile] = useState<{ name: string; header: string[]; rows: unknown[][] } | null>(null);
  const [map, setMap] = useState<Record<Key, number>>({ name: -1, mainCode: -1, subCode: -1, address: -1, city: -1, ips: -1 });
  const [stage, setStage] = useState<"" | "uploading" | "done" | "error">("");
  const [sent, setSent] = useState(0);
  const [msg, setMsg] = useState("");
  const [result, setResult] = useState<{ total: number; added: number; removed: number; first: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const r = regions.find((x) => x.id === region);

  const read = async (f: File) => {
    setStage(""); setResult(null); setMsg("");
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    // the biggest sheet is the directory
    const sheets = wb.SheetNames.map((n) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, defval: "", raw: false }));
    const rows = sheets.sort((a, b) => b.length - a.length)[0] ?? [];
    const h = findHeader(rows);
    const header = (rows[h] ?? []).map((c, i) => String(c ?? "").trim() || `Column ${i + 1}`);
    const body = rows.slice(h + 1).filter((row) => row.some((c) => String(c ?? "").trim()));
    const m = { name: -1, mainCode: -1, subCode: -1, address: -1, city: -1, ips: -1 } as Record<Key, number>;
    for (const fdef of FIELDS) m[fdef.key] = header.findIndex((c, i) => fdef.re.test(c) && !Object.values(m).includes(i));
    setMap(m); setFile({ name: f.name, header, rows: body });
  };

  const preview = useMemo(() => file ? file.rows.slice(0, 4) : [], [file]);
  const upload = async () => {
    if (!file || map.name < 0) return;
    setStage("uploading"); setSent(0); setMsg("");
    const call = async (body: object) => {
      const res = await fetch("/api/directory/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Upload failed");
      return j;
    };
    try {
      const { importId } = await call({ action: "start", officeId: region, fileName: file.name });
      const used = new Set(Object.values(map).filter((i) => i >= 0));
      const cell = (row: unknown[], i: number) => (i >= 0 ? String(row[i] ?? "").trim() : "");
      const rows = file.rows.map((row) => ({
        name: cell(row, map.name), mainCode: cell(row, map.mainCode), subCode: cell(row, map.subCode), address: cell(row, map.address),
        city: cell(row, map.city), ips: map.ips >= 0 && cell(row, map.ips) ? Number(cell(row, map.ips).replace(/,/g, "")) : null,
        extra: Object.fromEntries(file.header.map((hd, i) => [hd, cell(row, i)]).filter(([, v], i) => !used.has(i) && v).slice(0, 12)),
      })).filter((x) => x.name);
      for (let i = 0; i < rows.length; i += 1500) {
        await call({ action: "rows", importId, rows: rows.slice(i, i + 1500) });
        setSent(Math.min(rows.length, i + 1500));
      }
      setResult(await call({ action: "finish", importId }));
      setStage("done"); setFile(null); router.refresh();
    } catch (e) { setMsg((e as Error).message); setStage("error"); }
  };

  return (
    <section className="card flex flex-col gap-3 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[15px] font-semibold">{r?.active ? "Update the directory" : "Upload the region directory"}</div>
          <div className="text-[12px] text-muted">Excel or CSV export of registered employers. Updating replaces the old one and shows what changed.</div>
        </div>
      </div>
      {regions.length > 1 ? (
        <label className="flex flex-col gap-1"><span className="label">Region</span>
          <select className="input" value={region} onChange={(e) => setRegion(Number(e.target.value))}>{regions.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        </label>
      ) : null}
      {r?.active ? (
        <p className="rounded-xl bg-paper px-3 py-2 text-[13px] text-soft">
          In use: <b className="text-ink">{r.active.total.toLocaleString()} employers</b>, updated {niceDate(r.active.at.slice(0, 10))}{r.active.by ? ` by ${r.active.by.split(" ")[0]}` : ""}{r.active.fileName ? ` (${r.active.fileName})` : ""}
        </p>
      ) : null}

      <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ""; }} />
      {!file && stage !== "uploading" ? (
        <button onClick={() => input.current?.click()} className="btn btn-primary min-h-12 gap-2"><Icon name="upload" size={18} />{r?.active ? "Choose the new file" : "Choose a file"}</button>
      ) : null}

      {file && stage !== "uploading" ? (
        <div className="flex flex-col gap-3">
          <p className="text-[13px]"><b>{file.name}</b> · {file.rows.length.toLocaleString()} rows. Check which column is which:</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {FIELDS.map((f) => (
              <label key={f.key} className="flex flex-col gap-1">
                <span className="label">{f.label}{"need" in f && f.need ? " *" : ""}</span>
                <select className="input" value={map[f.key]} onChange={(e) => setMap((m) => ({ ...m, [f.key]: Number(e.target.value) }))}>
                  <option value={-1}>{"need" in f && f.need ? "Choose…" : "Not in this file"}</option>
                  {file.header.map((h, i) => <option key={i} value={i}>{h}</option>)}
                </select>
              </label>
            ))}
          </div>
          {map.name >= 0 ? (
            <div className="overflow-x-auto rounded-xl border border-line text-[12px]">
              <table className="w-full"><thead><tr className="bg-paper text-left">{(["name", "mainCode", "address", "ips"] as Key[]).filter((k) => map[k] >= 0).map((k) => <th key={k} className="px-2.5 py-1.5 font-semibold">{FIELDS.find((f) => f.key === k)!.label}</th>)}</tr></thead>
                <tbody>{preview.map((row, i) => <tr key={i} className="border-t border-line">{(["name", "mainCode", "address", "ips"] as Key[]).filter((k) => map[k] >= 0).map((k) => <td key={k} className="max-w-[220px] truncate px-2.5 py-1.5">{String(row[map[k]] ?? "")}</td>)}</tr>)}</tbody></table>
            </div>
          ) : null}
          <div className="flex gap-2">
            <button onClick={() => setFile(null)} className="btn btn-ghost min-h-11 flex-1">Cancel</button>
            <button onClick={upload} disabled={map.name < 0} className="btn btn-primary min-h-11 flex-[2]">{r?.active ? "Replace directory" : "Upload directory"}</button>
          </div>
        </div>
      ) : null}

      {stage === "uploading" ? (
        <div className="flex flex-col gap-2">
          <div className="h-2 overflow-hidden rounded bg-[#E4E8E3]"><div className="h-full bg-brand transition-all" style={{ width: `${file ? (sent / Math.max(1, file.rows.length)) * 100 : 100}%` }} /></div>
          <p className="text-[13px] text-soft">Uploading… {sent.toLocaleString()} of {file?.rows.length.toLocaleString()}</p>
        </div>
      ) : null}
      {stage === "done" && result ? (
        <p className="rounded-xl bg-[#EEF9F1] px-3 py-2.5 text-[13px] text-[#0B5A33]">
          <b>Directory {result.first ? "uploaded" : "updated"}: {result.total.toLocaleString()} employers.</b>
          {!result.first ? <> {result.added.toLocaleString()} new since last time, {result.removed.toLocaleString()} no longer listed.</> : null}
        </p>
      ) : null}
      {stage === "error" ? <p className="rounded-xl bg-[#FFF1EF] px-3 py-2 text-[13px] font-medium text-[#9A2A1C]">{msg}</p> : null}
    </section>
  );
}
