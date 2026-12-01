"use client";
import { useRef, useState, useTransition } from "react";
import { saveSignature, setPinRequired } from "@/app/actions";

type Member = { id: number; name: string; phone: string };

/**
 * Turn a phone photo of a signature into a small, transparent, tightly cropped PNG.
 * Lighting on paper is rarely even, so instead of one global cut-off we estimate the
 * paper brightness in each 32×32 patch and keep only pixels clearly darker than it.
 * `strength` (0–100) is how much darker than the paper a pixel must be to count as ink.
 */
async function cleanSignature(file: File, strength: number): Promise<string> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1200 / img.width, 1200 / img.height);
  const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const src = ctx.getImageData(0, 0, w, h).data;

  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) lum[i] = 0.299 * src[i * 4] + 0.587 * src[i * 4 + 1] + 0.114 * src[i * 4 + 2];

  // paper brightness per block = 90th percentile of that block
  const B = 32, bw = Math.ceil(w / B), bh = Math.ceil(h / B);
  const bg = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const vals: number[] = [];
    for (let y = by * B; y < Math.min(h, by * B + B); y++) for (let x = bx * B; x < Math.min(w, bx * B + B); x++) vals.push(lum[y * w + x]);
    vals.sort((a, b) => a - b);
    bg[by * bw + bx] = vals[Math.floor(vals.length * 0.9)] ?? 255;
  }

  const delta = 15 + strength * 0.6; // 15–75 levels darker than paper
  const alpha = new Uint8ClampedArray(w * h);
  const rowInk = new Uint32Array(h), colInk = new Uint32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const a = Math.max(0, Math.min(1, (bg[Math.floor(y / B) * bw + Math.floor(x / B)] - lum[i] - delta) / 25));
    alpha[i] = Math.round(a * 255);
    if (a > 0.5) { rowInk[y]++; colInk[x]++; }
  }
  // crop to rows/columns with real ink (ignores lone specks)
  let y0 = 0, y1 = h - 1, x0 = 0, x1 = w - 1;
  while (y0 < h && rowInk[y0] < 3) y0++;
  while (y1 > y0 && rowInk[y1] < 3) y1--;
  while (x0 < w && colInk[x0] < 3) x0++;
  while (x1 > x0 && colInk[x1] < 3) x1--;
  if (y0 >= y1 || x0 >= x1) throw new Error("Couldn't find a signature in that photo. Use a dark pen on plain white paper, in good light.");
  const pad = 6;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;

  const crop = document.createElement("canvas");
  crop.width = cw; crop.height = ch;
  const cctx = crop.getContext("2d")!;
  const out = cctx.createImageData(cw, ch);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const o = (y * cw + x) * 4;
    out.data[o] = 24; out.data[o + 1] = 30; out.data[o + 2] = 72; // deep blue-black ink
    out.data[o + 3] = alpha[(y + y0) * w + (x + x0)];
  }
  cctx.putImageData(out, 0, 0);

  // final size: at most 500×180 — plenty for print, small to store
  const s = Math.min(1, 500 / cw, 180 / ch);
  const fin = document.createElement("canvas");
  fin.width = Math.max(1, Math.round(cw * s)); fin.height = Math.max(1, Math.round(ch * s));
  fin.getContext("2d")!.drawImage(crop, 0, 0, fin.width, fin.height);
  return fin.toDataURL("image/png");
}

export function SignatureSettings({ initial, team }: {
  initial: { dataUrl: string | null; width: number; signatoryLine: string; showFooter: boolean; phone: string; hasPin: boolean; pinRequired: boolean; footerName: string; footerCell: string };
  team: Member[];
}) {
  const [dataUrl, setDataUrl] = useState(initial.dataUrl);
  const [width, setWidth] = useState(initial.width);
  const [line, setLine] = useState(initial.signatoryLine);
  const [footer, setFooter] = useState(initial.showFooter);
  const [phone, setPhone] = useState(initial.phone);
  const [footerName, setFooterName] = useState(initial.footerName);
  const [footerCell, setFooterCell] = useState(initial.footerCell);
  const [pin, setPin] = useState("");
  const [askPin, setAskPin] = useState(initial.pinRequired);
  const [pinSaving, startPin] = useTransition();
  const togglePin = () => { const v = !askPin; setAskPin(v); startPin(async () => { await setPinRequired(v); }); };
  const [strength, setStrength] = useState(40);
  const [file, setFile] = useState<File | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, start] = useTransition();
  const camRef = useRef<HTMLInputElement>(null);
  const upRef = useRef<HTMLInputElement>(null);

  const process = async (f: File, st = strength) => {
    setMsg(null); setBusy(true);
    try { setDataUrl(await cleanSignature(f, st)); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };
  const onFile = (f?: File) => { if (!f) return; setFile(f); process(f); };

  const save = () => start(async () => {
    setMsg(null);
    try {
      const r = await saveSignature({ dataUrl, width, signatoryLine: line, showFooter: footer, phone, pin: pin || undefined, footerName, footerCell });
      if (r.error) setMsg({ ok: false, text: r.error });
      else { setPin(""); setMsg({ ok: true, text: "Saved." }); }
    } catch {
      setMsg({ ok: false, text: "Couldn't reach the server. Check your connection and try again." });
    }
  });

  const pick = (m: Member) => { setFooterName(m.name); setFooterCell(m.phone); setFooter(true); };
  const checker = { backgroundColor: "#FAFBF9", backgroundImage: "linear-gradient(45deg,#EEF1ED 25%,transparent 25%,transparent 75%,#EEF1ED 75%),linear-gradient(45deg,#EEF1ED 25%,transparent 25%,transparent 75%,#EEF1ED 75%)", backgroundSize: "16px 16px", backgroundPosition: "0 0,8px 8px" };

  return (
    <div className="flex flex-col gap-3 px-4 lg:px-0">
      <div className="card flex flex-col gap-3 p-3">
        <div className="flex h-28 items-center justify-center rounded-xl border border-dashed border-[#C9CFC8]" style={checker}>
          {busy ? <span className="text-[13px] text-muted">Cleaning up the photo…</span>
            : dataUrl ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={dataUrl} alt="Your signature" style={{ width }} className="max-h-24 object-contain" />
            : <span className="text-[13px] text-muted">No signature yet</span>}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-ghost min-h-10 text-[13px]" onClick={() => camRef.current?.click()}>Take photo</button>
          <button className="btn btn-ghost min-h-10 text-[13px]" onClick={() => upRef.current?.click()}>Upload image</button>
          <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={upRef} type="file" accept="image/*" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
        <label className="flex items-center gap-3 text-[13px] text-soft"><span className="w-24">Size</span><input type="range" min={80} max={240} value={width} onChange={(e) => setWidth(Number(e.target.value))} className="flex-1 accent-[#0E5A3C]" /></label>
        {file ? (
          <label className="flex items-center gap-3 text-[13px] text-soft">
            <span className="w-24">Clean-up</span>
            <input type="range" min={0} max={100} value={strength} onChange={(e) => setStrength(Number(e.target.value))} onPointerUp={() => process(file)} onKeyUp={() => process(file)} className="flex-1 accent-[#0E5A3C]" />
          </label>
        ) : null}
        <p className="text-[12px] text-muted">Sign on plain white paper with a dark pen and photograph it close up. Shadows and the paper are removed automatically; if bits of shadow remain, move <b>Clean-up</b> to the right.</p>
        {dataUrl ? <button className="self-start text-[12px] font-semibold text-red-700" onClick={() => { setDataUrl(null); setFile(null); }}>Remove signature</button> : null}
      </div>

      <div className="card flex flex-col gap-3 p-3.5">
        <label className="flex flex-col gap-1"><span className="label">Signatory line</span><input className="input" value={line} onChange={(e) => setLine(e.target.value)} /></label>
        <label className="flex flex-col gap-1"><span className="label">My mobile</span><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="03xx-xxxxxxx" /></label>
        <label className="flex flex-col gap-1"><span className="label">{initial.hasPin ? "Change signing PIN" : "Signing PIN (4–6 digits)"}</span><input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder={initial.hasPin ? "Leave blank to keep" : "Asked before a batch is signed"} /></label>
        {initial.hasPin ? (
          <button onClick={togglePin} disabled={pinSaving} role="switch" aria-checked={askPin} className="flex items-center gap-3 text-left">
            <span className="flex-1"><span className="block text-[14px] font-semibold">Ask for my PIN when issuing notices</span>
              <span className="block text-[12px] text-muted">{askPin ? "On: you'll type your PIN before notices are signed." : "Off: notices are signed without asking. Saved."}</span></span>
            <span className={`flex h-6 w-10 shrink-0 rounded-full p-0.5 ${askPin ? "justify-end bg-brand" : "justify-start bg-[#C9CFC8]"}`}><span className="h-5 w-5 rounded-full bg-white" /></span>
          </button>
        ) : null}
      </div>

      <div className="card flex flex-col gap-3 p-3.5">
        <button onClick={() => setFooter(!footer)} className="flex items-center gap-3 text-left">
          <span className="flex-1"><span className="block text-[14px] font-semibold">Area officer at the foot</span><span className="block text-[12px] text-muted">Default for your notices. You can still change it for each batch.</span></span>
          <span className={`flex h-6 w-10 shrink-0 rounded-full p-0.5 ${footer ? "justify-end bg-brand" : "justify-start bg-[#C9CFC8]"}`}><span className="h-5 w-5 rounded-full bg-white" /></span>
        </button>
        {footer ? (
          <>
            {team.length > 1 ? (
              <div className="flex flex-wrap gap-2">
                {team.map((m) => (
                  <button key={m.id} onClick={() => pick(m)} className={`chip min-h-8 text-[12px] ${footerName === m.name ? "chip-on" : ""}`}>{m.name}</button>
                ))}
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1"><span className="label">Area officer</span><input className="input" value={footerName} onChange={(e) => setFooterName(e.target.value)} placeholder="Name" /></label>
              <label className="flex flex-col gap-1"><span className="label">Cell number</span><input className="input" value={footerCell} onChange={(e) => setFooterCell(e.target.value)} placeholder="03xx-xxxxxxx" /></label>
            </div>
          </>
        ) : null}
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
          {footer && footerName ? <span className="mt-2 whitespace-pre-line text-[10px] font-bold">{`AREA OFFICER: ${footerName.toUpperCase()}${footerCell ? `\nCELL NUMBER: ${footerCell}` : ""}`}</span> : null}
        </div>
      </div>

      <p className="px-1 text-[12px] text-soft">Only you can sign with this signature. Every notice records whose signature it carries{(initial.hasPin && askPin) || pin ? ", and your PIN is asked before a batch is signed" : ""}.</p>
      {msg ? <p className={`px-1 text-[13px] font-medium ${msg.ok ? "text-brand" : "text-red-700"}`}>{msg.text}</p> : null}
      <button className="btn btn-primary" disabled={pending || busy} onClick={save}>{pending ? "Saving…" : "Save"}</button>
    </div>
  );
}
