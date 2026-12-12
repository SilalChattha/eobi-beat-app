"use client";
import { useEffect, useRef, useState } from "react";
import { safePdfName } from "@/lib/fileName";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { canGoBack } from "./NavDepth";

/**
 * PDFs open inside the app (an installed app on Android can't show a PDF itself: it hands it to another
 * app and the Beat App window is gone). Pages are drawn with pdf.js; Back returns to where you were.
 */
export function PdfViewer({ src, name, back, load }: { src: string; name: string; back: string; /** make the PDF here instead of fetching src (offline) */ load?: () => Promise<Blob> }) {
  const router = useRouter();
  const pages = useRef<HTMLDivElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [count, setCount] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [err, setErr] = useState("");
  const doc = useRef<unknown>(null);

  const goBack = () => { if (canGoBack()) router.back(); else router.push(back); };

  // fetch + open the PDF once
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        let blob: Blob;
        if (load) blob = await load();
        else {
          const res = await fetch(src);
          if (!res.ok) throw new Error((await res.text()).slice(0, 200) || `Couldn't open the PDF (${res.status})`);
          blob = await res.blob();
        }
        const f = new File([blob], safePdfName(name), { type: "application/pdf" });
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        const d = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
        if (dead) return;
        doc.current = d; setFile(f); setCount(d.numPages); setState("ready");
      } catch (e) { if (!dead) { setErr((e as Error).message); setState("error"); } }
    })();
    return () => { dead = true; };
  }, [src, name]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pages are drawn only when near the screen (and freed when far away), so a long reprint stays light on a
  // phone. Each page fits the screen width and is sharp on high-density screens; redrawn when zoom changes.
  useEffect(() => {
    type Pg = { getViewport: (o: { scale: number }) => { width: number; height: number }; render: (o: object) => { promise: Promise<void>; cancel?: () => void } };
    const d = doc.current as { numPages: number; getPage: (n: number) => Promise<Pg> } | null;
    const box = pages.current;
    if (!d || !box || state !== "ready") return;
    let dead = false;
    let io: IntersectionObserver | null = null;
    (async () => {
      box.innerHTML = "";
      const width = Math.min(box.clientWidth, 900) * zoom;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const first = (await d.getPage(1)).getViewport({ scale: 1 });
      if (dead) return;
      const slots: HTMLDivElement[] = [];
      for (let n = 1; n <= d.numPages; n++) {
        const slot = document.createElement("div");
        slot.style.width = `${Math.floor(width)}px`; slot.style.height = `${Math.floor((first.height * width) / first.width)}px`;
        slot.className = "mx-auto mb-3 rounded-sm bg-white shadow-[0_1px_6px_rgba(0,0,0,0.18)]";
        slot.dataset.page = String(n); slot.setAttribute("aria-label", `Page ${n} of ${d.numPages}`);
        box.appendChild(slot); slots.push(slot);
      }
      const drawing = new Set<number>();
      const draw = async (slot: HTMLDivElement) => {
        const n = Number(slot.dataset.page);
        if (drawing.has(n) || slot.firstChild) return;
        drawing.add(n);
        try {
          const page = await d.getPage(n);
          if (dead || slot.dataset.near !== "1") return;
          const base = page.getViewport({ scale: 1 });
          const scale = width / base.width;
          const vp = page.getViewport({ scale: scale * dpr });
          const c = document.createElement("canvas");
          c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
          c.style.width = `${Math.floor(width)}px`; c.style.height = `${Math.floor(base.height * scale)}px`;
          c.className = "block rounded-sm";
          slot.style.height = c.style.height;
          await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
          if (!dead && slot.dataset.near === "1") slot.appendChild(c); else c.width = c.height = 0;
        } finally { drawing.delete(n); }
      };
      io = new IntersectionObserver((entries) => {
        for (const e of entries) {
          const slot = e.target as HTMLDivElement;
          if (e.isIntersecting) { slot.dataset.near = "1"; void draw(slot); }
          else { slot.dataset.near = "0"; const c = slot.firstChild as HTMLCanvasElement | null; if (c) { c.width = c.height = 0; c.remove(); } }
        }
      }, { rootMargin: "2000px 0px" });
      slots.forEach((el) => io!.observe(el));
    })();
    return () => { dead = true; io?.disconnect(); };
  }, [state, zoom]);

  const canShare = typeof navigator !== "undefined" && !!file && !!navigator.canShare?.({ files: [file] });
  const share = async () => { if (file) try { await navigator.share({ files: [file], title: file.name }); } catch { /* closed */ } };
  const download = () => {
    if (!file) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  // printing: computers show the PDF in a tab with the browser's print button
  const print = () => { if (file) window.open(URL.createObjectURL(file), "_blank"); };

  return (
    <div className="flex min-h-dvh flex-col bg-[#E4E8E3]">
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-white px-3 py-2 shadow-sm">
        <button onClick={goBack} aria-label="Back" className="btn btn-ghost min-h-11 w-11 shrink-0 p-0"><Icon name="chevron" size={20} className="rotate-90" /></button>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold">{name.replace(/\.pdf$/i, "")}</span>
          <span className="block text-[11px] text-muted">{state === "ready" ? `${count} page${count === 1 ? "" : "s"}` : state === "loading" ? "Opening…" : "Couldn't open"}</span>
        </span>
        <button onClick={() => setZoom((z) => Math.max(1, +(z - 0.5).toFixed(1)))} disabled={zoom <= 1} aria-label="Zoom out" className="btn btn-ghost min-h-10 w-10 shrink-0 p-0 text-[18px] disabled:opacity-40">−</button>
        <button onClick={() => setZoom((z) => Math.min(3, +(z + 0.5).toFixed(1)))} disabled={zoom >= 3} aria-label="Zoom in" className="btn btn-ghost min-h-10 w-10 shrink-0 p-0 text-[18px] disabled:opacity-40">+</button>
      </div>
      <div className="flex-1 overflow-auto px-3 py-3">
        {state === "loading" ? <div className="mx-auto mt-16 flex flex-col items-center gap-3 text-[13px] text-muted"><span className="h-8 w-8 animate-spin rounded-full border-[3px] border-[#C9CFC8] border-t-brand" />Preparing the letter…</div> : null}
        {state === "error" ? (
          <div className="card mx-auto mt-10 max-w-md p-5 text-center text-[14px]">
            <p className="font-semibold">The PDF couldn't be opened.</p>
            <p className="mt-1 text-[13px] text-muted">{err}</p>
            <button onClick={goBack} className="btn btn-primary mt-4 min-h-11 w-full">Go back</button>
          </div>
        ) : null}
        <div ref={pages} className={zoom > 1 ? "w-max" : ""} />
      </div>
      {state === "ready" ? (
        <div className="safe-bottom sticky bottom-0 flex gap-2 border-t border-line bg-white px-3 pb-2 pt-2">
          {canShare ? <button onClick={share} className="btn btn-primary min-h-11 flex-1 gap-1.5 text-[14px]"><Icon name="upload" size={16} />Share / Save</button> : null}
          <button onClick={download} className={`btn ${canShare ? "btn-ghost" : "btn-primary"} min-h-11 flex-1 gap-1.5 text-[14px]`}><Icon name="download" size={16} />Download</button>
          {!canShare ? <button onClick={print} className="btn btn-ghost min-h-11 flex-1 gap-1.5 text-[14px]"><Icon name="doc" size={16} />Print</button> : null}
        </div>
      ) : null}
    </div>
  );
}
