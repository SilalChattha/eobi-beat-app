"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import { logWhatsAppSend, noticeShareLink } from "@/app/actions";
import { letterOf } from "@/lib/constants";
import { dmy } from "@/lib/dates";
import { Icon } from "./Icon";
import { useBackClose } from "./useBackClose";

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

export function SendWhatsApp({ lead, notices, office, signoff, onClose }: {
  lead: { id: number; name: string; phones: string };
  notices: N[];
  office: { name: string; refPrefix: string };
  signoff: { name: string; cell: string };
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

  const defaultMsg = n
    ? `Assalam-o-Alaikum,\n\nPlease find attached the ${label} (Ref. ${office.refPrefix}${n.refNo}, dated ${dmy(n.issueDate)}) issued by the Employees' Old-Age Benefits Institution to M/S ${lead.name}.\n\nFor registration or any query, please contact ${signoff.name}${signoff.cell ? ` (${signoff.cell})` : ""}.\n\nEOBI, ${office.name}`
    : "";
  const [msg, setMsg] = useState(defaultMsg);
  useEffect(() => setMsg(defaultMsg), [noticeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pre-load the PDF so the share sheet can open straight from the tap (phones require that).
  const [file, setFile] = useState<File | null>(null);
  const [loadErr, setLoadErr] = useState("");
  useEffect(() => {
    if (!n) return;
    let stop = false;
    setFile(null); setLoadErr("");
    fetch(`/api/notices/letter/${n.id}`).then(async (r) => {
      if (!r.ok) throw new Error();
      const blob = await r.blob();
      const name = `EOBI ${label} ${n.refNo} - ${lead.name}`.replace(/[\\/:*?"<>|]+/g, " ").slice(0, 110) + ".pdf";
      if (!stop) setFile(new File([blob], name, { type: "application/pdf" }));
    }).catch(() => !stop && setLoadErr("Couldn't prepare the PDF. Check your connection."));
    return () => { stop = true; };
  }, [n?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const canShareFiles = typeof navigator !== "undefined" && !!file && !!navigator.canShare?.({ files: [file] });
  const [status, setStatus] = useState("");
  const [pending, start] = useTransition();
  const log = (method: "pdf" | "link") => logWhatsAppSend({ leadId: lead.id, noticeId, phone: phone.trim(), method, savePhone: choice === "other" && save });

  /** One share: the PDF with the message as its caption. */
  const sendPdf = async () => {
    if (!file) return;
    try { navigator.clipboard?.writeText(msg).catch(() => {}); } catch { /* clipboard not available */ }
    if (canShareFiles) {
      try {
        await navigator.share({ files: [file], text: msg, title: file.name });
        setStatus("Sent. It's recorded in this business's history.");
        start(async () => { await log("pdf"); });
      } catch { /* share menu closed without sending */ }
    } else {
      // computers / browsers without file sharing: download the PDF and open the chat with the message
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file); a.download = file.name; a.click();
      if (num) window.open(`https://wa.me/${num.wa}?text=${encodeURIComponent(msg)}`, "_blank");
      setStatus("PDF downloaded and chat opened with the message. Attach the PDF with 📎 → Document.");
      start(async () => { await log("pdf"); });
    }
  };

  const sendLink = () => start(async () => {
    if (!num) return;
    const w = window.open("about:blank", "_blank"); // open now so popup blockers allow it
    const r = await noticeShareLink(noticeId);
    if (r.error || !r.path) { w?.close(); setStatus(r.error ?? "Couldn't create the link."); return; }
    const text = `${msg}\n\nView or download the notice: ${window.location.origin}${r.path}`;
    const url = `https://wa.me/${num.wa}?text=${encodeURIComponent(text)}`;
    if (w) w.location.href = url; else window.location.href = url;
    await log("link");
    setStatus("Link sent. It's recorded in this business's history.");
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-center" role="dialog" aria-modal="true" aria-label="Send notice on WhatsApp">
      <button className="absolute inset-0 bg-[rgba(15,26,20,0.38)]" aria-label="Close" onClick={onClose} />
      <div className="sheet-enter safe-bottom relative flex max-h-[92dvh] w-full max-w-xl flex-col gap-4 overflow-y-auto rounded-t-3xl bg-white px-5 pb-4 pt-2 shadow-[0_-8px_30px_rgba(0,0,0,0.12)] lg:max-w-lg lg:rounded-3xl lg:px-6 lg:pt-5">
        <span className="mx-auto h-[5px] w-10 rounded bg-[#D3D8D2] lg:hidden" />
        <div>
          <div className="font-display text-xl font-semibold">Send notice on WhatsApp</div>
          <div className="text-[13px] text-muted">{lead.name}</div>
        </div>

        {sorted.length > 1 ? (
          <div className="flex flex-col gap-1.5">
            <span className="label">Letter</span>
            <div className="flex flex-col gap-1.5">
              {sorted.map((x) => (
                <button key={x.id} onClick={() => { setNoticeId(x.id); setStatus(""); }} aria-pressed={x.id === noticeId}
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

        <label className="flex flex-col gap-1.5">
          <span className="label">Message</span>
          <textarea className="input text-[14px]" rows={6} value={msg} onChange={(e) => setMsg(e.target.value)} />
        </label>

        <div className="flex flex-col gap-2">
          <button onClick={sendPdf} disabled={!file || !num}
            className="btn min-h-13 gap-2.5 bg-[#25D366] text-[15px] text-[#073B1F] hover:bg-[#1fbe5b] disabled:bg-[#E4E8E3] disabled:text-muted">
            <Icon name="whatsapp" size={20} />
            {file ? "Send PDF with message" : loadErr || "Preparing PDF…"}
          </button>
          <p className="text-[12px] leading-snug text-muted">
            {canShareFiles
              ? <>Opens the share menu with the PDF and your message together: choose WhatsApp, pick the chat, send. The message is also copied, in case a phone drops it.</>
              : <>On this device the PDF downloads and the chat opens with your message; attach the PDF with 📎 → Document.</>}
            {canShareFiles && num ? <> Number not in WhatsApp yet? <a href={`https://wa.me/${num.wa}`} target="_blank" rel="noreferrer" className="font-semibold text-[#0B6B34] underline">Open its chat first</a>, then send.</> : null}
          </p>
        </div>

        <button onClick={sendLink} disabled={!num || pending} className="btn btn-ghost min-h-11 text-[14px]">
          <Icon name="send" size={17} />Or send as a secure link (one tap, valid 30 days)
        </button>
        {status ? <p className="text-center text-[13px] font-medium text-brand">{status}</p> : null}
        <button onClick={onClose} className="text-[13px] font-semibold text-muted">Done</button>
      </div>
    </div>
  );
}
