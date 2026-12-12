"use client";
import { useEffect, useState } from "react";
import { useSync } from "@/lib/local/status";
import { discardOp, listOps, retryOp } from "@/lib/local/actions";
import { syncNow } from "@/lib/local/sync";
import { timeAgo } from "@/lib/dates";
import type { LOp } from "@/lib/local/db";
import { Icon } from "./Icon";
import { useBackClose } from "./useBackClose";

/** One-line sync state; tap it for what's waiting. */
export function SyncPill({ compact = false }: { compact?: boolean }) {
  const s = useSync();
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30_000); return () => clearInterval(t); }, []);
  let dot = "bg-green-600", text = s.lastSync ? `All saved · synced ${timeAgo(s.lastSync)}` : "Online";
  if (s.signedOut) { dot = "bg-red-600"; text = "Signed out: sign in to sync"; }
  else if (s.failed) { dot = "bg-red-600"; text = `${s.failed} change${s.failed === 1 ? "" : "s"} couldn't be saved`; }
  else if (!s.online) { dot = "bg-amber-500"; text = s.waiting ? `Offline · ${s.waiting} change${s.waiting === 1 ? "" : "s"} waiting` : "Offline · using the saved copy"; }
  else if (s.syncing && s.progress) { dot = "bg-sky-500 animate-pulse"; text = s.progress; }
  else if (s.syncing || s.waiting) { dot = "bg-sky-500 animate-pulse"; text = s.waiting ? `Syncing ${s.waiting} change${s.waiting === 1 ? "" : "s"}…` : "Syncing…"; }
  else if (s.slow) { dot = "bg-amber-500"; text = `Slow connection · ${s.lastSync ? `synced ${timeAgo(s.lastSync)}` : "saving on the phone"}`; }
  return (
    <>
      <button onClick={() => setOpen(true)} className="flex min-h-8 max-w-full items-center gap-1.5 rounded-full text-left text-[12px] font-semibold text-soft" aria-label="Sync status">
        <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
        <span className={`truncate ${compact ? "max-w-[46vw]" : ""}`}>{text}</span>
      </button>
      {open ? <SyncSheet onClose={() => setOpen(false)} /> : null}
    </>
  );
}

const WORD: Record<string, string> = { log: "Update", patch: "Change", flags: "Flag", wa: "WhatsApp", record: "Letters recorded", issue: "Notices issued offline", createLead: "New business" };

/** What's on this phone waiting to reach the server, and anything the server refused. */
export function SyncSheet({ onClose }: { onClose: () => void }) {
  useBackClose(onClose);
  const s = useSync();
  const [ops, setOps] = useState<LOp[]>([]);
  useEffect(() => {
    const load = () => void listOps().then(setOps);
    load();
    window.addEventListener("beat-local-changed", load);
    window.addEventListener("beat-op-done", load);
    return () => { window.removeEventListener("beat-local-changed", load); window.removeEventListener("beat-op-done", load); };
  }, []);
  const failed = ops.filter((o) => o.status === "failed"), waiting = ops.filter((o) => o.status === "waiting");
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center lg:items-center" role="dialog" aria-modal="true" aria-label="Sync">
      <button className="absolute inset-0 bg-[rgba(15,26,20,0.38)]" aria-label="Close" onClick={onClose} />
      <div className="sheet-enter safe-bottom relative flex max-h-[85dvh] w-full max-w-xl flex-col rounded-t-3xl bg-white lg:max-w-lg lg:rounded-3xl">
        <div className="flex items-start gap-3 px-5 pb-3 pt-4">
          <span className="min-w-0 flex-1">
            <span className="block font-display text-xl font-semibold">{!s.online ? "Offline" : s.syncing ? "Syncing…" : ops.length ? "Waiting to sync" : "All saved"}</span>
            <span className="block text-[13px] text-muted">
              {!s.online ? "Changes are saved on this phone and go to the server by themselves when there's a good connection."
                : s.lastSync ? `Last synced ${timeAgo(s.lastSync)}.` : "Your beats are being saved to this phone."}
              {s.slow && s.online ? " The connection is slow, so screens open from the saved copy." : ""}
            </span>
          </span>
          <button onClick={onClose} aria-label="Close" className="btn btn-ghost min-h-10 w-10 shrink-0 p-0"><Icon name="x" size={18} /></button>
        </div>
        <div className="flex flex-col gap-3 overflow-y-auto px-5 pb-4">
          {s.progress ? <p className="rounded-xl bg-paper px-3 py-2 text-[13px] text-soft">{s.progress}</p> : null}
          {failed.length ? (
            <section className="flex flex-col gap-2">
              <span className="text-[13px] font-semibold text-[#9A2A1C]">Couldn&apos;t be saved</span>
              {failed.map((o) => (
                <div key={o.id} className="flex flex-col gap-2 rounded-xl border border-[#F2B8B0] bg-[#FFF5F3] p-3">
                  <span className="text-[14px] font-semibold">{o.label || WORD[o.kind] || o.kind} <span className="font-normal text-muted">· {timeAgo(o.at)}</span></span>
                  <span className="text-[13px] text-[#9A2A1C]">{o.error}</span>
                  <div className="flex gap-2">
                    <button onClick={() => void retryOp(o.id)} className="btn btn-ghost min-h-10 flex-1 text-[13px]">Try again</button>
                    <button onClick={() => void discardOp(o.id)} className="btn btn-ghost min-h-10 flex-1 text-[13px] text-[#9A2A1C]">Discard</button>
                  </div>
                </div>
              ))}
            </section>
          ) : null}
          {waiting.length ? (
            <section className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold">Waiting · {waiting.length}</span>
              <div className="overflow-hidden rounded-xl border border-line">
                {waiting.map((o) => (
                  <div key={o.id} className="flex items-center gap-2 border-b border-[#F1F3F0] px-3 py-2.5 last:border-0">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                    <span className="min-w-0 flex-1 truncate text-[13px]">{o.label || WORD[o.kind] || o.kind}</span>
                    <span className="shrink-0 text-[11px] text-muted">{timeAgo(o.at)}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : !failed.length ? <p className="flex items-center gap-2 text-[13px] text-soft"><Icon name="check" size={16} className="text-brand" />Nothing waiting. Everything on this phone is on the server.</p> : null}
        </div>
        <div className="border-t border-line px-5 py-3">
          <button onClick={() => void syncNow()} disabled={s.syncing} className="btn btn-primary min-h-11 w-full gap-1.5">{s.syncing ? "Syncing…" : "Sync now"}</button>
        </div>
      </div>
    </div>
  );
}
