"use client";
import { useEffect, useState } from "react";
import Link from "next/link";

const KEY = "beat-reprint-sign";

/** Remembered choice: sign reprinted letters that have no signature on record (on unless turned off). */
export function useReprintSign(hasSignature: boolean) {
  const [on, setOn] = useState(true);
  useEffect(() => { try { setOn(localStorage.getItem(KEY) !== "0"); } catch { /* private mode */ } }, []);
  const set = (v: boolean) => { setOn(v); try { localStorage.setItem(KEY, v ? "1" : "0"); } catch { /* ignore */ } };
  return [hasSignature && on, set] as const;
}

export function SignToggle({ hasSignature, on, onChange, compact = false }: { hasSignature: boolean; on: boolean; onChange: (v: boolean) => void; compact?: boolean }) {
  if (!hasSignature) {
    return <p className="text-[12px] text-muted">Letters without a signature print unsigned. <Link href="/settings" className="font-semibold text-brand">Add your signature</Link> to sign them.</p>;
  }
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-center gap-3 text-left">
      <span className="min-w-0 flex-1">
        <span className={`block font-semibold ${compact ? "text-[13px]" : "text-[14px]"}`}>Sign with my signature</span>
        {compact ? null : <span className="block text-[12px] text-muted">Added to letters with no signature on record, like ones recorded from paper. Letters already signed keep their signer.</span>}
      </span>
      <span className={`flex h-6 w-10 shrink-0 rounded-full p-0.5 ${on ? "justify-end bg-brand" : "justify-start bg-[#C9CFC8]"}`}><span className="h-5 w-5 rounded-full bg-white" /></span>
    </button>
  );
}
