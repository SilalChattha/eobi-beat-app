"use client";
import { useState, useTransition } from "react";
import { voidBatch } from "@/app/actions";

export function VoidButton({ batchId }: { batchId: number }) {
  const [confirm, setConfirm] = useState(false);
  const [pending, start] = useTransition();
  if (!confirm) return <button className="btn btn-ghost min-h-9 px-3 text-[13px] text-red-700" onClick={() => setConfirm(true)}>Cancel</button>;
  return (
    <button className="btn min-h-9 bg-red-700 px-3 text-[13px] text-white" disabled={pending} onClick={() => start(() => voidBatch(batchId))}>
      {pending ? "…" : "Confirm cancel"}
    </button>
  );
}
