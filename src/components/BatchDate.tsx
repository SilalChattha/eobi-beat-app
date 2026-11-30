"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { changeBatchDateAction } from "@/app/notices/actions";
import { Icon } from "./Icon";

/** Change the issue date of a whole batch (its letters and follow-ups move with it). */
export function BatchDate({ batchId, date }: { batchId: number; date: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(date);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  if (!open) return <button onClick={() => setOpen(true)} className="btn btn-ghost min-h-9 flex-1 px-3 text-[13px]"><Icon name="edit" size={15} />Change date</button>;
  const save = () => start(async () => {
    const r = await changeBatchDateAction(batchId, value);
    if (r.error) { setErr(r.error); return; }
    setOpen(false); setErr(""); router.refresh();
  });
  return (
    <div className="flex w-full flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor={`bd-${batchId}`}>New issue date</label>
        <input id={`bd-${batchId}`} type="date" value={value} onChange={(e) => setValue(e.target.value)} className="input min-h-10 w-auto flex-1 text-[14px]" />
        <button onClick={save} disabled={pending} className="btn btn-primary min-h-10 px-4 text-[13px]">{pending ? "…" : "Save"}</button>
        <button onClick={() => { setOpen(false); setValue(date); setErr(""); }} className="btn btn-ghost min-h-10 px-3 text-[13px]">Cancel</button>
      </div>
      <span className="text-[11px] text-muted">All letters in this batch get the new date (on reprints too), and their follow-ups move with it.</span>
      {err ? <span className="text-[12px] font-medium text-red-700">{err}</span> : null}
    </div>
  );
}
