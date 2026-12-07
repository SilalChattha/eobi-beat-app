"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { safePdfName } from "@/lib/fileName";
import { REPRINT_PART } from "@/lib/reprint";

/**
 * Reprints a large set of sent notices as ONE PDF: the server renders them in parts of REPRINT_PART,
 * this joins the parts on the device (in order), then offers Save / Download / Print.
 */
export function BigReprint({ ids: given, name, query = "", onClose }: { ids: number[]; name: string; query?: string; onClose: () => void }) {
  const [ids] = useState(given); // fixed when opened, so a parent re-render never restarts the job
  const parts = Math.ceil(ids.length / REPRINT_PART);
  const [done, setDone] = useState(0);
  const [phase, setPhase] = useState<"fetch" | "join" | "ready" | "error">("fetch");
  const [err, setErr] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pages, setPages] = useState(0);
  const stop = useRef<AbortController | null>(null);
  const url = useRef("");

  useEffect(() => {
    const ac = new AbortController(); stop.current = ac;
    (async () => {
      try {
        const chunks = Array.from({ length: parts }, (_, i) => ids.slice(i * REPRINT_PART, (i + 1) * REPRINT_PART));
        const get = async (c: number[], tries = 2): Promise<ArrayBuffer> => {
          const r = await fetch(`/api/notices/reprint?ids=${c.join(",")}${query ? "&" + query : ""}`, { signal: ac.signal });
          if (!r.ok) { if (tries > 1 && r.status >= 500) return get(c, tries - 1); throw new Error((await r.text()).slice(0, 200) || `Part failed (${r.status})`); }
          const b = await r.arrayBuffer(); setDone((d) => d + 1); return b;
        };
        // two parts at a time; joined strictly in order
        const results: Promise<ArrayBuffer>[] = [];
        let next = 0;
        const start = () => { if (next < chunks.length) { const i = next++; results[i] = get(chunks[i]); results[i].then(start, () => {}); } };
        start(); start();
        const { PDFDocument } = await import("pdf-lib");
        const out = await PDFDocument.create();
        for (let i = 0; i < chunks.length; i++) {
          while (!results[i]) await new Promise((r) => setTimeout(r, 50));
          const src = await PDFDocument.load(await results[i]);
          for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
        }
        if (ac.signal.aborted) return;
        setPhase("join");
        const bytes = await out.save();
        const f = new File([bytes as BlobPart], safePdfName(name), { type: "application/pdf" });
        url.current = URL.createObjectURL(f);
        setPages(out.getPageCount()); setFile(f); setPhase("ready");
      } catch (e) {
        if (!ac.signal.aborted) { setErr((e as Error).message); setPhase("error"); }
      }
    })();
    return () => { ac.abort(); if (url.current) URL.revokeObjectURL(url.current); };
  }, [ids, name, parts, query]);

  const canShare = typeof navigator !== "undefined" && !!file && !!navigator.canShare?.({ files: [file] });
  const share = async () => { if (file) try { await navigator.share({ files: [file], title: file.name }); } catch { /* closed */ } };
  const download = () => { if (!file) return; const a = document.createElement("a"); a.href = url.current; a.download = file.name; a.click(); };
  const print = () => { if (file) window.open(url.current, "_blank"); };
  const pct = phase === "fetch" ? Math.round((done / parts) * 90) : phase === "join" ? 95 : 100;

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-label="Preparing reprint">
      <div className="safe-bottom w-full max-w-md rounded-t-3xl bg-white p-5 sm:rounded-3xl">
        <div className="flex items-start gap-3">
          <span className="min-w-0 flex-1">
            <span className="block font-display text-[19px] font-semibold">{phase === "ready" ? "Ready to print" : `Reprinting ${ids.length.toLocaleString()} letters`}</span>
            <span className="block text-[13px] text-muted">
              {phase === "fetch" ? `Preparing part ${Math.min(done + 1, parts)} of ${parts}… keep this screen open.`
                : phase === "join" ? "Joining the parts into one PDF…"
                : phase === "ready" ? `One PDF · ${pages.toLocaleString()} pages · ${(file!.size / 1e6).toFixed(1)} MB`
                : "Something went wrong."}
            </span>
          </span>
          <button onClick={() => { stop.current?.abort(); onClose(); }} aria-label="Close" className="btn btn-ghost min-h-10 w-10 shrink-0 p-0"><Icon name="x" size={18} /></button>
        </div>
        {phase !== "ready" && phase !== "error" ? (
          <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-[#E9ECE8]"><div className="h-full rounded-full bg-brand transition-all duration-500" style={{ width: `${pct}%` }} /></div>
        ) : null}
        {phase === "error" ? <p className="mt-3 text-[13px] font-medium text-red-700">{err} Try again, or select fewer letters.</p> : null}
        {phase === "ready" ? (
          <div className="mt-4 flex flex-col gap-2">
            {canShare ? <button onClick={share} className="btn btn-primary min-h-12 gap-1.5"><Icon name="upload" size={16} />Share / Save</button> : null}
            <button onClick={download} className={`btn ${canShare ? "btn-ghost" : "btn-primary"} min-h-12 gap-1.5`}><Icon name="download" size={16} />Download</button>
            {!canShare ? <button onClick={print} className="btn btn-ghost min-h-12 gap-1.5"><Icon name="doc" size={16} />Open to print</button> : null}
          </div>
        ) : null}
        {phase === "fetch" && parts > 1 ? <p className="mt-3 text-[12px] text-muted">Large sets are made in parts of {REPRINT_PART} and joined into one file on this device.</p> : null}
      </div>
    </div>
  );
}
