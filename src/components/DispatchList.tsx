"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

/**
 * "Dispatch list" for any set of sent notices: ref. no., date, letter and establishment, listed by ref. no.,
 * as a PDF to print or an Excel sheet. Works for thousands of letters (sent by POST, not in the address).
 */
export function DispatchList({ ids, officer = "", className = "", label = "Dispatch list" }: { ids: number[]; officer?: string; className?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" disabled={!ids.length} onClick={() => setOpen(true)} className={className || "btn btn-ghost gap-1.5"}><Icon name="list" size={16} />{label}</button>
      {open ? <DispatchSheet ids={ids} officer={officer} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function DispatchSheet({ ids: given, officer, onClose }: { ids: number[]; officer: string; onClose: () => void }) {
  const [ids] = useState(given);
  const [state, setState] = useState<"pick" | "work" | "ready" | "error">("pick");
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState("");
  const url = useRef("");
  const ac = useRef<AbortController | null>(null);
  useEffect(() => () => { ac.current?.abort(); if (url.current) URL.revokeObjectURL(url.current); }, []);

  const make = async (format: "pdf" | "xlsx") => {
    setState("work"); setErr("");
    const c = new AbortController(); ac.current = c;
    try {
      const r = await fetch("/api/notices/dispatch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, format, officer }), signal: c.signal });
      if (!r.ok) throw new Error((await r.text()).slice(0, 200) || `Couldn't make the list (${r.status})`);
      const blob = await r.blob();
      const name = (r.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1]) ?? `Dispatch register.${format}`;
      const f = new File([blob], name, { type: blob.type });
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = URL.createObjectURL(f);
      setFile(f); setState("ready");
    } catch (e) { if (!c.signal.aborted) { setErr((e as Error).message); setState("error"); } }
  };
  const canShare = typeof navigator !== "undefined" && !!file && !!navigator.canShare?.({ files: [file] });
  const share = async () => { if (file) try { await navigator.share({ files: [file], title: file.name }); } catch { /* closed */ } };
  const download = () => { if (!file) return; const a = document.createElement("a"); a.href = url.current; a.download = file.name; a.click(); };
  const isPdf = file?.type === "application/pdf";

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label="Dispatch list">
      <button className="absolute inset-0 bg-[rgba(15,26,20,0.38)]" aria-label="Close" onClick={onClose} />
      <div className="safe-bottom relative w-full max-w-md rounded-t-3xl bg-white p-5 sm:rounded-3xl">
        <div className="flex items-start gap-3">
          <span className="min-w-0 flex-1">
            <span className="block font-display text-[19px] font-semibold">Dispatch list</span>
            <span className="block text-[13px] text-muted">{ids.length.toLocaleString()} letter{ids.length === 1 ? "" : "s"} · ref. no., date, letter, establishment and address, in ref. no. order</span>
          </span>
          <button onClick={onClose} aria-label="Close" className="btn btn-ghost min-h-10 w-10 shrink-0 p-0"><Icon name="x" size={18} /></button>
        </div>
        {state === "pick" || state === "error" ? (
          <div className="mt-4 flex flex-col gap-2">
            <button onClick={() => make("pdf")} className="btn btn-primary min-h-12 gap-1.5"><Icon name="doc" size={16} />PDF to print</button>
            <button onClick={() => make("xlsx")} className="btn btn-ghost min-h-12 gap-1.5"><Icon name="download" size={16} />Excel sheet</button>
            {err ? <p className="text-[13px] font-medium text-red-700">{err}</p> : null}
          </div>
        ) : null}
        {state === "work" ? (
          <div className="mt-5 flex items-center gap-3 text-[14px] text-soft"><span className="h-6 w-6 animate-spin rounded-full border-[3px] border-[#C9CFC8] border-t-brand" />Making the list…</div>
        ) : null}
        {state === "ready" && file ? (
          <div className="mt-4 flex flex-col gap-2">
            <p className="text-[13px] text-soft">{file.name} · {(file.size / 1024).toFixed(0)} KB</p>
            {canShare ? <button onClick={share} className="btn btn-primary min-h-12 gap-1.5"><Icon name="upload" size={16} />Share / Save</button> : null}
            <button onClick={download} className={`btn ${canShare ? "btn-ghost" : "btn-primary"} min-h-12 gap-1.5`}><Icon name="download" size={16} />Download</button>
            {isPdf && !canShare ? <button onClick={() => window.open(url.current, "_blank")} className="btn btn-ghost min-h-12 gap-1.5"><Icon name="doc" size={16} />Open to print</button> : null}
            <button onClick={() => { setFile(null); setState("pick"); }} className="text-[13px] font-semibold text-brand">Other format</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
