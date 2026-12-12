"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import { safePdfName } from "@/lib/fileName";
import { saveWaMessage } from "@/app/actions";
import { saveLog, saveWhatsAppSend } from "@/lib/local/actions";
import { noticesPdfFromSrc } from "@/lib/local/letters";
import { useLocalMode } from "@/lib/local/mode";
import { DEFAULT_WA, fillWa, toTemplate, type WaValues } from "@/lib/waMessage";
import Link from "next/link";
import { letterOf } from "@/lib/constants";
import { dmy } from "@/lib/dates";
import { Icon } from "./Icon";
import { useBackClose } from "./useBackClose";

/** One numbered step of the send screen: highlighted when it's the current one, ticked when done. */
function StepCard({ no, title, children, state }: { no: number; title: string; children: React.ReactNode; state: "now" | "done" | "later" }) {
  return (
    <div className={`flex flex-col gap-2.5 rounded-2xl border p-3.5 ${state === "now" ? "border-[#7FD69E] bg-[#F4FBF6] shadow-[0_0_0_3px_rgba(37,211,102,0.12)]" : state === "done" ? "border-line bg-white" : "border-line bg-white opacity-60"}`}>
      <div className="flex items-center gap-2.5">
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${state === "done" ? "bg-[#25D366] text-white" : state === "now" ? "bg-[#0B6B34] text-white" : "bg-[#E4E8E3] text-muted"}`}>
          {state === "done" ? <Icon name="check" size={15} strokeWidth={3} /> : no}
        </span>
        <span className="text-[15px] font-semibold">{title}</span>
        {state === "done" ? <span className="ml-auto text-[12px] font-semibold text-[#0B6B34]">Done</span> : null}
      </div>
      {state === "done" ? null : children}
    </div>
  );
}

type N = { id: number; type: string; refNo: string; issueDate: string };

/** "0300-1234567", "+92 300 1234567", "923001234567" → "923001234567". Returns null if it can't be a Pakistani number. */
export function toWhatsApp(raw: string): { wa: string; mobile: boolean } | null {
  let d = raw.replace(/\D/g, "");
  if (d.startsWith("0092")) d = d.slice(2);
  if (d.startsWith("0")) d = "92" + d.slice(1);
  if (d.length === 10 && d.startsWith("3")) d = "92" + d;
  if (!d.startsWith("92") || d.length < 11 || d.length > 13) return null;
  return { wa: d, mobile: /^923\d{9}$/.test(d) };
}

const splitPhones = (p: string) => p.split(/[,;/\n]| or /i).map((x) => x.trim()).filter((x) => x.replace(/\D/g, "").length >= 7);

export function SendWhatsApp({ lead, notices, office, signoff, template, pdfQuery = "", printWith = null, onClose }: {
  lead: { id: number; name: string; phones: string };
  notices: N[];
  office: { name: string; refPrefix: string };
  signoff: { name: string; cell: string };
  template?: string | null;
  /** extra options for the letter route, e.g. "sign=1&fn=…" for an old letter with no signature on record */
  pdfQuery?: string;
  /** the signature / area officer choices, shown when the letter has none on record */
  printWith?: React.ReactNode;
  onClose: () => void;
}) {
  useBackClose(onClose);
  const sorted = useMemo(() => [...notices].sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.id - a.id), [notices]);
  const listed = splitPhones(lead.phones);
  const [noticeId, setNoticeId] = useState(sorted[0]?.id ?? 0);
  const [choice, setChoice] = useState<string>(listed[0] ?? "other");
  const [other, setOther] = useState("");
  const [save, setSave] = useState(true);
  const n = sorted.find((x) => x.id === noticeId);
  const label = n ? letterOf(n.type)?.label ?? "Notice" : "";
  const phone = choice === "other" ? other : choice;
  const num = toWhatsApp(phone);

  // The officer's own wording (Settings → WhatsApp message), filled in with this letter's details.
  const values: WaValues | null = n ? {
    business: lead.name, letter: label, ref: `${office.refPrefix}${n.refNo}`, date: dmy(n.issueDate),
    officer: signoff.name, "officer cell": signoff.cell, office: office.name,
  } : null;
  const [tpl, setTpl] = useState(template ?? null);
  const defaultMsg = values ? fillWa(tpl, values) : "";
  const [msg, setMsg] = useState(defaultMsg);
  const [editing, setEditing] = useState(false);
  useEffect(() => setMsg(defaultMsg), [noticeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [kept, setKept] = useState("");
  const keepAsUsual = () => {
    if (!values) return;
    let t = toTemplate(msg, values);
    // with no cell number the "({officer cell})" part was left out of the message; keep it in the saved wording
    if (!values["officer cell"] && /\(\{officer cell\}\)/i.test(tpl ?? DEFAULT_WA) && !/\{officer cell\}/i.test(t)) t = t.replace("{officer}", "{officer} ({officer cell})");
    start(async () => { await saveWaMessage(t); setTpl(t); setKept("Saved. Future notices will start with this message."); });
  };

  const local = useLocalMode();
  // The PDF, loaded ahead so the share menu can open straight from the tap (phones require that).
  const [file, setFile] = useState<File | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [reload, setReload] = useState(0);
  const [attachErr, setAttachErr] = useState("");
  useEffect(() => {
    if (!n) return;
    let stop = false;
    setFile(null); setLoadErr("");
    const src = `/api/notices/letter/${n.id}${pdfQuery ? "?" + pdfQuery : ""}`;
    const name = safePdfName(`EOBI ${label} ${n.refNo} - ${lead.name}`);
    // from the server; with no connection (or a letter made offline), drawn on the phone from its copy
    const fromServer = async () => {
      if (local || n.id < 0) throw new Error("local");
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 8000);
      try { const r = await fetch(src, { cache: "no-store", signal: ac.signal }); if (!r.ok) throw new Error(`${r.status}`); return new File([await r.blob()], name, { type: "application/pdf" }); }
      finally { clearTimeout(t); }
    };
    fromServer().catch(() => noticesPdfFromSrc(src, name))
      .then((f) => { if (!stop) setFile(f); })
      .catch((e) => !stop && setLoadErr(`Couldn't prepare the PDF${(e as Error).message ? ` (${(e as Error).message})` : ""}.`));
    return () => { stop = true; };
  }, [n?.id, reload, pdfQuery]); // eslint-disable-line react-hooks/exhaustive-deps

  const canShareFiles = typeof navigator !== "undefined" && !!file && !!navigator.canShare?.({ files: [file] });
  // where they are: 1 = send the message, 2 = attach the PDF, 3 = done
  const [step, setStep] = useState<1 | 2 | 3>(1);
  useEffect(() => setStep(1), [noticeId, choice, other]);
  const [pending, start] = useTransition();
  const log = () => start(async () => { await saveWhatsAppSend({ leadId: lead.id, noticeId, phone: phone.trim(), savePhone: choice === "other" && save }); });
  const chatUrl = num ? `https://wa.me/${num.wa}?text=${encodeURIComponent(msg)}` : "";

  // after sending: was this business also visited in person? (sorts it under "In person" on Today)
  const [visit, setVisit] = useState<"" | "visit" | "visit_in" | "none">("");
  const [visitBusy, startVisit] = useTransition();
  const answerVisit = (k: "visit" | "visit_in" | "none") => {
    setVisit(k);
    if (k === "none") return;
    const label = n ? letterOf(n.type)?.label ?? "Notice" : "Notice";
    startVisit(async () => {
      await saveLog({ leadId: lead.id, kind: k, note: `${label}${n ? `, Ref ${n.refNo}` : ""}: also sent on WhatsApp` });
    });
  };

  const [downloaded, setDownloaded] = useState(false);
  const download = () => {
    if (!file) return;
    setDownloaded(true);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  };
  const attachPdf = async () => {
    setAttachErr("");
    if (!file) { setAttachErr(loadErr || "The PDF is still loading. Tap again in a moment."); return; }
    if (canShareFiles) {
      try {
        // the file alone (the message already went in step 1)
        await navigator.share({ files: [file] });
        setStep(3); log();
      } catch (e) {
        const err = e as DOMException;
        if (err?.name === "AbortError") return; // they closed the menu
        // say what the phone said, so it can be fixed, and offer the way that always works
        setAttachErr(`Your phone didn't open the share menu${err?.name ? ` (${err.name}${err.message ? `: ${err.message}` : ""})` : ""}.`);
      }
    } else {
      // computers: download it, then attach it in the open chat
      download();
      setStep(3); log();
    }
  };

  const who = <b className="font-semibold text-ink">{phone || "the number"}</b>;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-center" role="dialog" aria-modal="true" aria-label="Send notice on WhatsApp">
      <button className="absolute inset-0 bg-[rgba(15,26,20,0.38)]" aria-label="Close" onClick={onClose} />
      <div className="sheet-enter safe-bottom relative flex max-h-[92dvh] w-full max-w-xl flex-col gap-4 overflow-y-auto rounded-t-3xl bg-white px-5 pb-4 pt-2 shadow-[0_-8px_30px_rgba(0,0,0,0.12)] lg:max-w-lg lg:rounded-3xl lg:px-6 lg:pt-5">
        <span className="mx-auto h-[5px] w-10 rounded bg-[#D3D8D2] lg:hidden" />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="font-display text-xl font-semibold">Send notice on WhatsApp</div>
            <div className="truncate text-[13px] text-muted">{lead.name}</div>
          </div>
          <button onClick={onClose} aria-label="Close" className="btn btn-ghost min-h-10 w-10 shrink-0 p-0"><Icon name="x" size={18} /></button>
        </div>
        {printWith && step !== 3 ? printWith : null}

        {step === 3 ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl bg-[#EEF9F1] px-4 py-6 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#25D366] text-white"><Icon name="check" size={26} strokeWidth={3} /></span>
            <div className="text-[16px] font-semibold">Notice sent</div>
            <p className="max-w-xs text-[13px] leading-snug text-soft">
              {!downloaded ? <>Message and PDF are on their way to {who}.</> : <>The PDF is downloaded. In the WhatsApp chat, attach it with <b>📎 → Document</b> and send.</>}
              {" "}It's recorded in this business's history.
            </p>
            <div className="mt-1 w-full rounded-xl border border-[#BFE3CB] bg-white p-3 text-left">
              {!visit ? (
                <>
                  <div className="text-[14px] font-semibold">Did you also meet them in person?</div>
                  <div className="mt-2 grid gap-2">
                    <button disabled={visitBusy} onClick={() => answerVisit("visit")} className="btn btn-ghost min-h-11 justify-start gap-2 text-[14px]"><Icon name="pin" size={16} />Yes, I visited them</button>
                    <button disabled={visitBusy} onClick={() => answerVisit("visit_in")} className="btn btn-ghost min-h-11 justify-start gap-2 text-[14px]"><Icon name="home" size={16} />They came to our office</button>
                    <button disabled={visitBusy} onClick={() => answerVisit("none")} className="btn btn-ghost min-h-11 justify-start gap-2 text-[14px]"><Icon name="whatsapp" size={16} />No, WhatsApp only</button>
                  </div>
                </>
              ) : (
                <div className="flex items-center gap-2 text-[13px] text-soft">
                  <Icon name="check" size={16} className="shrink-0 text-[#0B6B34]" />
                  <span className="min-w-0 flex-1">{visit === "none" ? "Kept as WhatsApp only." : visitBusy ? "Saving the visit…" : visit === "visit" ? "Visit recorded too." : "Office visit recorded too."}</span>
                  <button onClick={() => setVisit("")} disabled={visitBusy || visit !== "none"} className={`text-[13px] font-semibold text-brand ${visit !== "none" ? "hidden" : ""}`}>Change</button>
                </div>
              )}
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <button onClick={() => setStep(2)} className="btn btn-ghost min-h-10 text-[13px]">Attach the PDF again</button>
              <button onClick={onClose} className="btn btn-primary min-h-10 text-[13px]">Done</button>
            </div>
          </div>
        ) : (
          <>
            {sorted.length > 1 ? (
              <div className="flex flex-col gap-1.5">
                <span className="label">Letter</span>
                <div className="flex flex-col gap-1.5">
                  {sorted.map((x) => (
                    <button key={x.id} onClick={() => setNoticeId(x.id)} aria-pressed={x.id === noticeId}
                      className={`flex min-h-11 items-center gap-2.5 rounded-xl border px-3 py-2 text-left ${x.id === noticeId ? "border-brand bg-brand-wash" : "border-edge bg-white"}`}>
                      <span className={`h-4 w-4 shrink-0 rounded-full border-2 ${x.id === noticeId ? "border-brand bg-brand shadow-[inset_0_0_0_2px_white]" : "border-[#B8C0B9]"}`} />
                      <span className="min-w-0 flex-1 text-[14px] font-medium">{letterOf(x.type)?.label}</span>
                      <span className="shrink-0 text-[12px] text-muted">Ref {x.refNo} · {dmy(x.issueDate)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : n ? <div className="rounded-xl bg-paper px-3 py-2.5 text-[14px]"><b className="font-semibold">{label}</b> <span className="text-muted">· Ref {n.refNo} · {dmy(n.issueDate)}</span></div> : null}

            <div className="flex flex-col gap-1.5">
              <span className="label">Send to</span>
              <div className="flex flex-wrap gap-1.5">
                {listed.map((p) => <button key={p} onClick={() => setChoice(p)} className={`chip ${choice === p ? "chip-on" : ""}`}>{p}</button>)}
                <button onClick={() => setChoice("other")} className={`chip ${choice === "other" ? "chip-on" : ""}`}>{listed.length ? "Another number" : "Enter number"}</button>
              </div>
              {choice === "other" ? (
                <>
                  <input className="input" type="tel" inputMode="tel" autoFocus value={other} onChange={(e) => setOther(e.target.value)} placeholder="03xx-xxxxxxx" />
                  <label className="flex items-center gap-2 text-[13px] text-soft"><input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} className="h-4 w-4 accent-[#0E5A3C]" />Save this number on the business</label>
                </>
              ) : null}
              {phone && !num ? <p className="text-[12px] font-medium text-red-700">That doesn't look like a Pakistani phone number.</p> : null}
              {num && !num.mobile ? <p className="text-[12px] font-medium text-amber-800">This looks like a landline. WhatsApp usually needs a mobile number (03xx…).</p> : null}
            </div>

            <StepCard no={1} title="Send the message" state={step === 1 ? "now" : "done"}>
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-muted">This text will be typed into the chat:</span>
                <button onClick={() => setEditing((e) => !e)} className="text-[13px] font-semibold text-brand">{editing ? "Done editing" : "Edit message"}</button>
              </div>
              {editing ? (
                <div className="flex flex-col gap-2">
                  <textarea className="input text-[14px]" rows={8} autoFocus value={msg} onChange={(e) => { setMsg(e.target.value); setKept(""); }} />
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    {msg !== defaultMsg ? <button onClick={keepAsUsual} disabled={pending} className="text-[13px] font-semibold text-brand">Save as my usual message</button> : null}
                    {msg !== defaultMsg ? <button onClick={() => { setMsg(defaultMsg); setKept(""); }} className="text-[13px] font-semibold text-muted">Undo changes</button> : null}
                    <Link href="/settings#whatsapp" className="text-[13px] font-semibold text-muted underline">Message settings</Link>
                  </div>
                  {kept ? <p className="text-[12px] font-medium text-brand">{kept}</p> : <p className="text-[12px] text-muted">Changes here are for this message only, unless you save them.</p>}
                </div>
              ) : (
                <div className="rounded-xl bg-[#ECE5DD] p-2.5">
                  <div className="ml-auto max-w-[94%] whitespace-pre-wrap break-words rounded-xl rounded-tr-sm bg-[#D9FDD3] px-3 py-2 text-[13px] leading-snug text-[#111B21] shadow-sm">{msg}</div>
                </div>
              )}
              {chatUrl ? (
                <a href={chatUrl} target="_blank" rel="noreferrer" onClick={() => setTimeout(() => setStep(2), 600)}
                  className="btn min-h-13 gap-2.5 bg-[#25D366] text-[16px] text-[#073B1F] hover:bg-[#1fbe5b]">
                  <Icon name="whatsapp" size={22} />Open chat &amp; send message
                </a>
              ) : (
                <button disabled className="btn min-h-13 gap-2.5 bg-[#E4E8E3] text-[15px] text-muted"><Icon name="whatsapp" size={22} />Choose a mobile number first</button>
              )}
              <p className="text-[12px] leading-snug text-muted">WhatsApp opens the chat with {who} (even if it's not saved in your phone) with this message typed in. Press <b className="text-soft">Send ➤</b>, then come back here.</p>
            </StepCard>

            <StepCard no={2} title="Attach the PDF" state={step === 2 ? "now" : step === 1 ? "later" : "done"}>
              <div className="flex items-center gap-2.5 rounded-xl bg-paper px-3 py-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#E5484D] text-white"><Icon name="doc" size={18} /></span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{file?.name ?? (loadErr || "Preparing the PDF…")}</span>
              </div>
              {attachErr ? (
                <div className="flex flex-col gap-2 rounded-xl border border-[#F2B8B0] bg-[#FFF1EF] p-3 text-[13px] text-[#9A2A1C]">
                  <span className="font-medium">{attachErr}</span>
                  <span className="text-soft">Try again, or download the PDF and attach it in the WhatsApp chat with <b className="text-ink">📎 → Document</b>.</span>
                  <div className="flex gap-2">
                    <button onClick={attachPdf} className="btn btn-ghost min-h-10 flex-1 text-[13px]">Try again</button>
                    <button onClick={() => { download(); setStep(3); log(); }} className="btn btn-primary min-h-10 flex-1 gap-1.5 text-[13px]"><Icon name="download" size={15} />Download PDF</button>
                  </div>
                </div>
              ) : null}
              {loadErr ? <button onClick={() => setReload((x) => x + 1)} className="btn btn-ghost min-h-10 text-[13px]">Couldn&apos;t load the PDF. Try again</button> : null}
              <button onClick={attachPdf} disabled={!file || !num}
                className="btn min-h-13 gap-2.5 bg-[#25D366] text-[16px] text-[#073B1F] hover:bg-[#1fbe5b] disabled:bg-[#E4E8E3] disabled:text-muted">
                <Icon name="doc" size={20} />{canShareFiles || !file ? "Attach PDF in WhatsApp" : "Download the PDF"}
              </button>
              <ol className="flex flex-col gap-1.5">
                {(canShareFiles || !file ? [
                  <>In the menu that opens, choose <b className="text-ink">WhatsApp</b>.</>,
                  <>Pick the same chat. It's usually at the top, since you just messaged it. If not, search {who}.</>,
                  <>Press <b className="text-ink">Send ➤</b>.</>,
                ] : [
                  <>The PDF downloads to this computer.</>,
                  <>In the WhatsApp chat, tap <b className="text-ink">📎 → Document</b> and choose it.</>,
                  <>Press <b className="text-ink">Send ➤</b>.</>,
                ]).map((t, i) => (
                  <li key={i} className="flex items-start gap-2 text-[13px] leading-snug text-soft">
                    <span className="mt-px w-4 shrink-0 text-right font-bold text-[#0B6B34]">{String.fromCharCode(97 + i)}.</span><span className="min-w-0">{t}</span>
                  </li>
                ))}
              </ol>
            </StepCard>
            {step === 1 ? <button onClick={() => setStep(2)} className="text-center text-[13px] font-semibold text-muted">Message already sent? Skip to the PDF</button> : <button onClick={() => setStep(1)} className="text-center text-[13px] font-semibold text-muted">← Back to step 1</button>}
          </>
        )}
      </div>
    </div>
  );
}
