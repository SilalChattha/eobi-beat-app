"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import { logWhatsAppSend, noticeShareLink, saveWaMessage } from "@/app/actions";
import { DEFAULT_WA, fillWa, toTemplate, type WaValues } from "@/lib/waMessage";
import Link from "next/link";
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

export function SendWhatsApp({ lead, notices, office, signoff, template, onClose }: {
  lead: { id: number; name: string; phones: string };
  notices: N[];
  office: { name: string; refPrefix: string };
  signoff: { name: string; cell: string };
  template?: string | null;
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

  // The letter's secure link, made ahead so the tap opens WhatsApp at once.
  const [link, setLink] = useState("");
  const [linkErr, setLinkErr] = useState("");
  useEffect(() => {
    if (!n) return;
    let stop = false;
    setLink(""); setLinkErr("");
    noticeShareLink(n.id).then((r) => { if (stop) return; if (r.path) setLink(`${window.location.origin}${r.path}`); else setLinkErr(r.error ?? "Couldn't make the link."); })
      .catch(() => !stop && setLinkErr("Couldn't make the link. Check your connection."));
    return () => { stop = true; };
  }, [n?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const linkText = `${msg}\n\nView or download the letter:\n${link}`;
  const chatUrl = num && link ? `https://wa.me/${num.wa}?text=${encodeURIComponent(linkText)}` : "";

  // The PDF, loaded only if they choose to attach it (phones need it ready before the tap).
  const [pdfMode, setPdfMode] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [loadErr, setLoadErr] = useState("");
  useEffect(() => {
    if (!n || !pdfMode) return;
    let stop = false;
    setFile(null); setLoadErr("");
    fetch(`/api/notices/letter/${n.id}`).then(async (r) => {
      if (!r.ok) throw new Error();
      const blob = await r.blob();
      const name = `EOBI ${label} ${n.refNo} - ${lead.name}`.replace(/[\\/:*?"<>|]+/g, " ").slice(0, 110) + ".pdf";
      if (!stop) setFile(new File([blob], name, { type: "application/pdf" }));
    }).catch(() => !stop && setLoadErr("Couldn't prepare the PDF. Check your connection."));
    return () => { stop = true; };
  }, [n?.id, pdfMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const canShareFiles = typeof navigator !== "undefined" && !!file && !!navigator.canShare?.({ files: [file] });
  const [sent, setSent] = useState<"" | "link" | "pdf">("");
  const [pending, start] = useTransition();
  const log = (method: "pdf" | "link") => start(async () => { await logWhatsAppSend({ leadId: lead.id, noticeId, phone: phone.trim(), method, savePhone: choice === "other" && save }); });

  const sendPdf = async () => {
    if (!file) return;
    try { navigator.clipboard?.writeText(msg).catch(() => {}); } catch { /* no clipboard */ }
    if (canShareFiles) {
      try { await navigator.share({ files: [file], text: msg, title: file.name }); setSent("pdf"); log("pdf"); } catch { /* closed without sending */ }
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file); a.download = file.name; a.click();
      if (num) window.open(`https://wa.me/${num.wa}?text=${encodeURIComponent(msg)}`, "_blank");
      setSent("pdf"); log("pdf");
    }
  };

  const Steps = ({ items }: { items: React.ReactNode[] }) => (
    <ol className="flex flex-col gap-1.5">
      {items.map((t, i) => (
        <li key={i} className="flex items-start gap-2.5 text-[13px] leading-snug text-soft">
          <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#DCF5E5] text-[11px] font-bold text-[#0B6B34]">{i + 1}</span>
          <span className="min-w-0">{t}</span>
        </li>
      ))}
    </ol>
  );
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

        {sent ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl bg-[#EEF9F1] px-4 py-6 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#25D366] text-white"><Icon name="check" size={26} strokeWidth={3} /></span>
            <div className="text-[16px] font-semibold">{sent === "link" ? "WhatsApp is open" : "Shared"}</div>
            <p className="max-w-xs text-[13px] leading-snug text-soft">
              {sent === "link" ? <>In WhatsApp, press <b>Send ➤</b>. The message and the letter's link are already typed in.</> : <>If WhatsApp didn't show the chat, search for {who} there.</>}
              {" "}It's recorded in this business's history.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {sent === "link" && chatUrl ? <a href={chatUrl} target="_blank" rel="noreferrer" className="btn btn-ghost min-h-10 text-[13px]">Open WhatsApp again</a> : null}
              <button onClick={onClose} className="btn btn-primary min-h-10 text-[13px]">Done</button>
            </div>
          </div>
        ) : (
          <>
            {sorted.length > 1 ? (
              <div className="flex flex-col gap-1.5">
                <span className="label">1 · Which letter</span>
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
              <span className="label">{sorted.length > 1 ? "2 · " : ""}Send to</span>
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

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="label">{sorted.length > 1 ? "3 · " : ""}What they'll get</span>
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
                <div className="rounded-2xl bg-[#ECE5DD] p-3">
                  <div className="ml-auto max-w-[92%] whitespace-pre-wrap break-words rounded-xl rounded-tr-sm bg-[#D9FDD3] px-3 py-2 text-[13px] leading-snug text-[#111B21] shadow-sm">
                    {pdfMode ? <span className="mb-1.5 flex items-center gap-2 rounded-lg bg-white/70 px-2 py-1.5 text-[12px] font-medium"><Icon name="doc" size={16} />{label} (PDF)</span> : null}
                    {msg}
                    {pdfMode ? null : <>{"\n\n"}View or download the letter:{"\n"}<span className="text-[#027EB5] underline">{link ? link.replace(/^https?:\/\//, "").slice(0, 38) + "…" : "link is being made…"}</span></>}
                  </div>
                </div>
              )}
            </div>

            {!pdfMode ? (
              <div className="flex flex-col gap-3 rounded-2xl border border-[#BEE8CC] bg-[#F4FBF6] p-3.5">
                {chatUrl ? (
                  <a href={chatUrl} target="_blank" rel="noreferrer" onClick={() => { setSent("link"); log("link"); }}
                    className="btn min-h-13 gap-2.5 bg-[#25D366] text-[16px] text-[#073B1F] hover:bg-[#1fbe5b]">
                    <Icon name="whatsapp" size={22} />Open chat in WhatsApp
                  </a>
                ) : (
                  <button disabled className="btn min-h-13 gap-2.5 bg-[#E4E8E3] text-[15px] text-muted">
                    <Icon name="whatsapp" size={22} />{!num ? "Choose a mobile number first" : linkErr || "Getting ready…"}
                  </button>
                )}
                <Steps items={[
                  <>WhatsApp opens the chat with {who}, even if it's not saved in your phone.</>,
                  <>The message and a link to the letter are already typed in.</>,
                  <>Press <b className="text-ink">Send ➤</b>. They tap the link to open the letter (works for 30 days).</>,
                ]} />
              </div>
            ) : (
              <div className="flex flex-col gap-3 rounded-2xl border border-[#BEE8CC] bg-[#F4FBF6] p-3.5">
                <button onClick={sendPdf} disabled={!file || !num}
                  className="btn min-h-13 gap-2.5 bg-[#25D366] text-[16px] text-[#073B1F] hover:bg-[#1fbe5b] disabled:bg-[#E4E8E3] disabled:text-muted">
                  <Icon name="doc" size={20} />{!num ? "Choose a mobile number first" : file ? "Share the PDF" : loadErr || "Preparing the PDF…"}
                </button>
                <Steps items={canShareFiles || !file ? [
                  <>Tap <b className="text-ink">Share the PDF</b>, then choose <b className="text-ink">WhatsApp</b> in the menu.</>,
                  <>Search for {who} and pick the chat. Phones can't open the chat for you when a file is attached.</>,
                  <>Press <b className="text-ink">Send ➤</b>. The message goes with the PDF.</>,
                ] : [
                  <>The PDF downloads and WhatsApp opens the chat with {who} and the message.</>,
                  <>Attach the PDF with <b className="text-ink">📎 → Document</b>.</>,
                  <>Press <b className="text-ink">Send ➤</b>.</>,
                ]} />
                {num && (canShareFiles || !file) ? <p className="text-[12px] leading-snug text-muted">Can't find {phone} in WhatsApp? <a href={`https://wa.me/${num.wa}`} target="_blank" rel="noreferrer" className="font-semibold text-[#0B6B34] underline">Start the chat first</a>, come back, then share.</p> : null}
              </div>
            )}

            <button onClick={() => setPdfMode((m) => !m)} disabled={pending} className="text-center text-[13px] font-semibold text-brand">
              {pdfMode ? "← Send a link instead (opens the chat directly)" : "Attach the PDF file instead"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
