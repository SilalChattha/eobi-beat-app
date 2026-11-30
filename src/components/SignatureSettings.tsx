"use client";
import { useRef, useState, useTransition } from "react";
import { saveSignature } from "@/app/actions";

/** Turn a photo of a signature on white paper into a transparent, tightly cropped PNG. */
async function cleanSignature(file: File, threshold: number): Promise<string> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / img.width);
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h);
  let minX = w, minY = h, maxX = 0, maxY = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const lum = 0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2];
    if (lum > threshold) { d.data[i + 3] = 0; continue; }
    // darker = more opaque; nudge ink toward a deep blue-black
    d.data[i + 3] = Math.min(255, Math.round((threshold - lum) * (255 / Math.max(1, threshold - 40))));
    d.data[i] = Math.round(d.data[i] * 0.6); d.data[i + 1] = Math.round(d.data[i + 1] * 0.6); d.data[i + 2] = Math.round(d.data[i + 2] * 0.75);
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  ctx.putImageData(d, 0, 0);
  if (maxX <= minX || maxY <= minY) throw new Error("Couldn't find a signature in that photo. Try a darker pen and plain white paper.");
  const pad = 8;
  const cw = Math.min(w, maxX - minX + pad * 2), ch = Math.min(h, maxY - minY + pad * 2);
  const out = document.createElement("canvas");
  const outScale = Math.min(1, 600 / cw);
  out.width = Math.round(cw * outScale); out.height = Math.round(ch * outScale);
  out.getContext("2d")!.drawImage(c, Math.max(0, minX - pad), Math.max(0, minY - pad), cw, ch, 0, 0, out.width, out.height);
  return out.toDataURL("image/png");
}

export function SignatureSettings({ initial }: { initial: { dataUrl: string | null; width: number; signatoryLine: string; showFooter: boolean; phone: string; hasPin: boolean; name: string } }) {
  const [dataUrl, setDataUrl] = useState(initial.dataUrl);
  const [width, setWidth] = useState(initial.width);
  const [line, setLine] = useState(initial.signatoryLine);
  const [footer, setFooter] = useState(initial.showFooter);
  const [phone, setPhone] = useState(initial.phone);
  const [pin, setPin] = useState("");
  const [threshold, setThreshold] = useState(170);
  const [file, setFile] = useState<File | null>(null);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const camRef = useRef<HTMLInputElement>(null);
  const upRef = useRef<HTMLInputElement>(null);

  const process = async (f: File, t = threshold) => {
    setMsg("");
    try { setDataUrl(await cleanSignature(f, t)); } catch (e) { setMsg((e as Error).message); }
  };
  const onFile = (f?: File) => { if (!f) return; setFile(f); process(f); };

  const save = () => start(async () => {
    try {
      await saveSignature({ dataUrl, width, signatoryLine: line, showFooter: footer, phone, pin: pin || undefined });
      setPin("");
      setMsg("Saved.");
    } catch (e) { setMsg((e as Error).message); }
  });

  const checker = { backgroundColor: "#FAFBF9", backgroundImage: "linear-gradient(45deg,#EEF1ED 25%,transparent 25%,transparent 75%,#EEF1ED 75%),linear-gradient(45deg,#EEF1ED 25%,transparent 25%,transparent 75%,#EEF1ED 75%)", backgroundSize: "16px 16px", backgroundPosition: "0 0,8px 8px" };

  return (
    <div className="flex flex-col gap-3 px-4 lg:px-0">
      <div className="card flex flex-col gap-3 p-3">
        <div className="flex h-28 items-center justify-center rounded-xl border border-dashed border-[#C9CFC8]" style={checker}>
          {dataUrl ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={dataUrl} alt="Your signature" style={{ width }} className="max-h-24 object-contain" /> : <span className="text-[13px] text-muted">No signature yet</span>}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-ghost h-10 text-[13px]" onClick={() => camRef.current?.click()}>Take photo</button>
          <button className="btn btn-ghost h-10 text-[13px]" onClick={() => upRef.current?.click()}>Upload image</button>
          <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          <input ref={upRef} type="file" accept="image/*" hidden onChange={(e) => onFile(e.target.files?.[0])} />
        </div>
        <label className="flex items-center gap-3 text-[13px] text-soft"><span className="w-20">Size</span><input type="range" min={80} max={240} value={width} onChange={(e) => setWidth(Number(e.target.value))} className="flex-1 accent-[#0E5A3C]" /></label>
        {file ? <label className="flex items-center gap-3 text-[13px] text-soft"><span className="w-20">Clean-up</span><input type="range" min={110} max={230} value={threshold} onChange={(e) => { const t = Number(e.target.value); setThreshold(t); process(file, t); }} className="flex-1 accent-[#0E5A3C]" /></label> : null}
        <p className="text-[12px] text-muted">Sign on plain white paper with a dark pen and take the photo in good light. The paper is removed automatically.</p>
        {dataUrl ? <button className="self-start text-[12px] font-semibold text-red-700" onClick={() => { setDataUrl(null); setFile(null); }}>Remove signature</button> : null}
      </div>

      <div className="card flex flex-col gap-3 p-3.5">
        <label className="flex flex-col gap-1"><span className="label">Signatory line</span><input className="input" value={line} onChange={(e) => setLine(e.target.value)} /></label>
        <label className="flex flex-col gap-1"><span className="label">My mobile (printed at the foot)</span><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="03xx-xxxxxxx" /></label>
        <button onClick={() => setFooter(!footer)} className="flex items-center gap-3 text-left">
          <span className="flex-1 text-[14px] font-medium">Print area officer name &amp; cell at the foot</span>
          <span className={`flex h-6 w-10 rounded-full p-0.5 ${footer ? "justify-end bg-brand" : "justify-start bg-[#C9CFC8]"}`}><span className="h-5 w-5 rounded-full bg-white" /></span>
        </button>
        <label className="flex flex-col gap-1"><span className="label">{initial.hasPin ? "Change signing PIN" : "Signing PIN (4–6 digits)"}</span><input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder={initial.hasPin ? "Leave blank to keep" : "Asked before a batch is signed"} /></label>
      </div>

      <div>
        <div className="label mb-1.5 px-1">Preview on a notice</div>
        <div className="flex flex-col gap-1 rounded-md bg-white px-5 py-4 font-serif shadow-sm">
          <span className="text-[11px] text-[#555]">…recovered as arrears under Land Revenue Act, 1967.</span>
          <span className="flex flex-col items-center self-end text-[12px]">
            <span>Yours’ faithfully</span>
            {dataUrl ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={dataUrl} alt="" style={{ width: width * 0.55 }} className="max-h-14 object-contain" /> : <span className="h-9" />}
            <b>{line || "REGIONAL HEAD"}</b>
          </span>
          {footer ? <span className="mt-2 whitespace-pre-line text-[10px] font-bold">{`AREA OFFICER: ${initial.name.toUpperCase()}\nCELL NUMBER: ${phone}`}</span> : null}
        </div>
      </div>

      <p className="px-1 text-[12px] text-soft">Only you can sign with this signature. Every notice records whose signature it carries{initial.hasPin || pin ? ", and your PIN is asked before a batch is signed" : ""}.</p>
      {msg ? <p className="px-1 text-[13px] font-medium text-brand">{msg}</p> : null}
      <button className="btn btn-primary" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save signature"}</button>
    </div>
  );
}
