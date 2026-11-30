"use client";
import { useRef, useState, useTransition } from "react";
import { saveWaMessage } from "@/app/actions";
import { DEFAULT_WA, WA_FIELDS, fillWa, sampleValues } from "@/lib/waMessage";
import { Icon } from "./Icon";

/** Settings card: the officer's own WhatsApp message for notices, with tap-to-insert fill-ins and a live preview. */
export function WaMessageSettings({ initial }: { initial: string | null }) {
  const [text, setText] = useState(initial ?? DEFAULT_WA);
  const [saved, setSaved] = useState(initial ?? DEFAULT_WA);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const box = useRef<HTMLTextAreaElement>(null);

  const insert = (key: string) => {
    const el = box.current;
    const tag = `{${key}}`;
    if (!el) { setText((t) => t + tag); return; }
    const a = el.selectionStart ?? text.length, b = el.selectionEnd ?? text.length;
    const next = text.slice(0, a) + tag + text.slice(b);
    setText(next); setNote("");
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + tag.length, a + tag.length); });
  };
  const unknown = [...text.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]).filter((k) => !WA_FIELDS.some((f) => f.key === k.toLowerCase()));

  return (
    <section id="whatsapp" className="card mx-4 mt-6 flex scroll-mt-20 flex-col gap-3 p-3.5 lg:mx-0">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#DCF5E5] text-[#0B6B34]"><Icon name="whatsapp" size={17} /></span>
        <div className="min-w-0">
          <div className="text-[15px] font-semibold">WhatsApp message</div>
          <div className="text-[12px] text-muted">What goes with every notice you send. The link to the letter is added below it.</div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="label">Tap to add a detail where the cursor is</span>
        <div className="flex flex-wrap gap-1.5">
          {WA_FIELDS.map((f) => (
            <button key={f.key} type="button" onClick={() => insert(f.key)} className="chip min-h-9 px-3 text-[13px]">+ {f.label}</button>
          ))}
        </div>
      </div>

      <textarea ref={box} className="input font-mono text-[13px] leading-relaxed" rows={10} value={text} onChange={(e) => { setText(e.target.value); setNote(""); }} />
      {unknown.length ? <p className="text-[12px] font-medium text-amber-800">Not recognised, will be sent as typed: {unknown.map((k) => `{${k}}`).join(", ")}</p> : null}

      <div className="flex flex-col gap-1.5">
        <span className="label">Preview</span>
        <div className="rounded-2xl bg-[#ECE5DD] p-3">
          <div className="ml-auto max-w-[92%] whitespace-pre-wrap break-words rounded-xl rounded-tr-sm bg-[#D9FDD3] px-3 py-2 text-[13px] leading-snug text-[#111B21] shadow-sm">
            {fillWa(text, sampleValues)}{"\n\n"}View or download the letter:{"\n"}<span className="text-[#027EB5] underline">beat-app…/n/…</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button disabled={pending || text === saved} onClick={() => start(async () => { await saveWaMessage(text); setSaved(text); setNote("Saved. Your next notice will use it."); })} className="btn btn-primary min-h-11 text-[14px]">
          {pending ? "Saving…" : "Save message"}
        </button>
        {text !== DEFAULT_WA ? <button onClick={() => { setText(DEFAULT_WA); setNote("Back to the standard message. Save to keep it."); }} className="btn btn-ghost min-h-11 text-[14px]">Use the standard message</button> : null}
        {note ? <span className="text-[13px] font-medium text-brand">{note}</span> : null}
      </div>
    </section>
  );
}
