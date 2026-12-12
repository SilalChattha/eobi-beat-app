"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveFlags } from "@/lib/local/actions";
import { useAfterSave } from "@/lib/local/mode";
import { Icon } from "./Icon";

/** Star / resolve buttons for the bulk-selection bar. */
export function BulkFlags({ ids, resolvedView, allStarred, onDone }: { ids: number[]; resolvedView: boolean; allStarred: boolean; onDone: () => void }) {
  const router = useRouter(); void router;
  const afterSave = useAfterSave();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const run = (op: "star" | "unstar" | "resolve" | "reopen") => start(async () => {
    const r = await saveFlags(ids, op);
    setConfirm(false); onDone(); afterSave(r);
  });
  if (confirm) {
    return (
      <span className="flex items-center gap-1.5">
        <button className="btn min-h-12 bg-ink px-3 text-[13px] text-white" disabled={pending} onClick={() => run("resolve")}>{pending ? "…" : `Resolve ${ids.length}`}</button>
        <button className="btn btn-ghost min-h-12 px-3 text-[13px]" onClick={() => setConfirm(false)}>Back</button>
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5">
      <button className="btn btn-ghost min-h-12 px-3" disabled={pending} onClick={() => run(allStarred ? "unstar" : "star")} aria-label={allStarred ? "Remove star" : "Star selected"} title={allStarred ? "Remove star" : "Star"}>
        <Icon name="star" size={18} className={allStarred ? "fill-[#F59E0B] text-[#D97706]" : ""} />
      </button>
      {resolvedView
        ? <button className="btn btn-ghost min-h-12 px-3 text-[13px]" disabled={pending} onClick={() => run("reopen")}>Reopen</button>
        : <button className="btn btn-ghost min-h-12 px-3" disabled={pending} onClick={() => setConfirm(true)} aria-label="Mark selected as resolved" title="Mark resolved"><Icon name="resolve" size={18} /></button>}
      <button className="btn btn-ghost min-h-12 px-3 text-[13px]" onClick={onDone}>Clear</button>
    </span>
  );
}
