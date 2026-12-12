"use client";
import { useState, useTransition } from "react";
import { logout } from "@/app/actions";
import { forgetLocal, syncNow } from "@/lib/local/sync";
import { useSync } from "@/lib/local/status";

/** Sign out, and remove this phone's copy of the beats. Warns first if changes haven't reached the server. */
export function SignOutButton() {
  const s = useSync();
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const out = () => start(async () => { await forgetLocal(); await logout(); });
  const unsent = s.waiting + s.failed;
  if (asking && unsent) {
    return (
      <div className="mx-5 mt-4 flex flex-col gap-2 rounded-xl border border-[#E8C77A] bg-[#FFF8E8] p-3 lg:mx-0">
        <p className="text-[13px] text-ink"><b>{unsent} change{unsent === 1 ? "" : "s"}</b> on this phone haven&apos;t reached the server yet. Signing out deletes them.</p>
        <div className="flex gap-2">
          <button onClick={() => { setAsking(false); void syncNow(); }} className="btn btn-primary min-h-11 flex-1">Sync first</button>
          <button onClick={out} disabled={pending} className="btn btn-ghost min-h-11 flex-1 text-[#9A2A1C]">Sign out anyway</button>
        </div>
      </div>
    );
  }
  return <div className="mx-5 mt-4 lg:mx-0"><button onClick={() => (unsent ? setAsking(true) : out())} disabled={pending} className="btn btn-ghost w-full">{pending ? "Signing out…" : "Sign out"}</button></div>;
}
