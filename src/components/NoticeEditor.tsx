"use client";
import { useState, useTransition } from "react";
import { addPastNoticeAction, editNoticeAction, removeNoticeAction } from "@/app/notices/actions";
import { letterOf } from "@/lib/constants";
import { useBackClose } from "./useBackClose";

type N = { id: number; type: string; refNo: string; issueDate: string };

/** Edit one letter's date / ref. no., remove it, or record a step that was sent on paper. */
export function NoticeEditor({ leadId, type, notice, today, refPrefix, onClose }: {
  leadId: number; type: string; notice: N | null; today: string; refPrefix: string; onClose: (changed: boolean) => void;
}) {
  useBackClose(() => onClose(false));
  const [date, setDate] = useState(notice?.issueDate ?? today);
  const [ref, setRef] = useState(notice?.refNo ?? "");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const label = letterOf(type)?.label ?? "Letter";
  const save = () => start(async () => {
    const r = notice ? await editNoticeAction(notice.id, date, ref) : await addPastNoticeAction(leadId, type, date, ref);
    if (r.error) setErr(r.error); else onClose(true);
  });
  const remove = () => start(async () => {
    const r = await removeNoticeAction(notice!.id);
    if (r.error) setErr(r.error); else onClose(true);
  });
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-center" role="dialog" aria-modal="true" aria-label={label}>
      <button className="absolute inset-0 bg-[rgba(15,26,20,0.38)]" aria-label="Close" onClick={() => onClose(false)} />
      <div className="sheet-enter safe-bottom relative flex w-full max-w-xl flex-col gap-3.5 rounded-t-3xl bg-white px-5 pb-4 pt-2 shadow-[0_-8px_30px_rgba(0,0,0,0.12)] lg:max-w-md lg:rounded-3xl lg:px-6 lg:pt-5">
        <span className="mx-auto h-[5px] w-10 rounded bg-[#D3D8D2] lg:hidden" />
        <div>
          <div className="font-display text-xl font-semibold">{label}</div>
          <div className="text-[13px] text-muted">{notice ? "Change the date or ref. no. of this letter." : "Not sent from the app. If it went out on paper, record it here."}</div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1"><span className="label">Dated</span><input type="date" className="input" value={date} max={today} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="flex flex-col gap-1"><span className="label">Ref. no.</span><input className="input" inputMode="numeric" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. 3145" /></label>
        </div>
        <span className="-mt-1.5 text-[11px] text-muted [overflow-wrap:anywhere]">Printed as {refPrefix}{ref || "…"}. Later letters quote this number and date.</span>
        {err ? <p className="text-[13px] font-medium text-red-700">{err}</p> : null}
        <button className="btn btn-primary" disabled={pending} onClick={save}>{pending ? "Saving…" : notice ? "Save changes" : "Record as sent"}</button>
        {notice ? (
          confirmRemove ? (
            <div className="flex flex-col gap-2 rounded-xl bg-[#FEF2F2] p-3">
              <span className="text-[13px] text-[#7F1D1D]">Remove {label} {notice.refNo}? Use this only if it was recorded by mistake. The status steps back to the previous letter.</span>
              <div className="flex gap-2">
                <button className="btn btn-ghost min-h-10 flex-1 text-[13px]" onClick={() => setConfirmRemove(false)}>Keep it</button>
                <button className="btn min-h-10 flex-1 bg-red-700 text-[13px] text-white" disabled={pending} onClick={remove}>Remove letter</button>
              </div>
            </div>
          ) : (
            <button className="min-h-10 text-[13px] font-semibold text-red-700" onClick={() => setConfirmRemove(true)}>Remove this letter…</button>
          )
        ) : null}
        <button className="min-h-10 text-[13px] font-semibold text-muted" onClick={() => onClose(false)}>Cancel</button>
      </div>
    </div>
  );
}
