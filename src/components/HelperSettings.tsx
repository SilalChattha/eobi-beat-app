"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addHelperAction, removeHelperAction } from "@/app/finder/actions";
import { Icon } from "./Icon";
import { timeAgo } from "@/lib/dates";

type H = { id: number; name: string; owner: string; lastSeenAt: string | null; online: boolean; cbaReachable: boolean; busy: string; mine: boolean };

/** Connect office PCs running the Beat App helper (Lead Finder searches + live CBA checks). */
export function HelperSettings({ helpers, appUrl }: { helpers: H[]; appUrl: string }) {
  const [name, setName] = useState("Office PC");
  const [made, setMade] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <section id="helper" className="card mx-4 mt-6 flex scroll-mt-20 flex-col gap-3 p-3.5 lg:mx-0">
      <div className="flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-tint text-brand"><Icon name="monitor" size={17} /></span>
        <div className="min-w-0">
          <div className="text-[15px] font-semibold">Office PC helper</div>
          <div className="text-[12px] text-muted">A PC that runs Lead Finder searches and live CBA checks for the app. For CBA it must be on the EOBI network.</div>
        </div>
      </div>
      {helpers.length ? (
        <div className="overflow-hidden rounded-xl border border-line">
          {helpers.map((h) => (
            <div key={h.id} className="flex items-center gap-3 border-b border-[#F1F3F0] px-3 py-2.5 last:border-0">
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${h.online ? "bg-[#22C55E]" : "bg-[#C9CFC8]"}`} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold">{h.name} <span className="font-normal text-muted">· {h.owner.split(" ")[0]}</span></span>
                <span className="block truncate text-[12px] text-muted">
                  {h.online ? <>On now{h.cbaReachable ? " · on the EOBI network" : " · not on the EOBI network (no CBA)"}{h.busy ? ` · ${h.busy}` : ""}</> : h.lastSeenAt ? `Last on ${timeAgo(h.lastSeenAt)}` : "Not started yet"}
                </span>
              </span>
              {h.mine ? <button disabled={pending} onClick={() => { if (confirm(`Disconnect ${h.name}? It will need a new code to connect again.`)) start(async () => { await removeHelperAction(h.id); router.refresh(); }); }} className="text-[12px] font-semibold text-muted">Disconnect</button> : null}
            </div>
          ))}
        </div>
      ) : null}
      {made ? (
        <div className="flex flex-col gap-2 rounded-xl border border-[#BEE8CC] bg-[#F4FBF6] p-3">
          <span className="text-[13px] font-semibold">Connection code for {made.name}</span>
          <code className="break-all rounded-lg bg-white px-2.5 py-2 text-[13px]">{made.token}</code>
          <div className="flex gap-2">
            <button onClick={() => { void navigator.clipboard.writeText(made.token); setCopied(true); }} className="btn btn-primary min-h-10 flex-1 text-[13px]">{copied ? "Copied" : "Copy code"}</button>
            <button onClick={() => { setMade(null); router.refresh(); }} className="btn btn-ghost min-h-10 text-[13px]">Done</button>
          </div>
          <ol className="list-decimal pl-5 text-[12px] leading-snug text-soft">
            <li>On the PC, unzip the Beat App helper and double-click <b>start_helper.bat</b>.</li>
            <li>When it asks, paste the app address <b className="break-all">{appUrl}</b> and this code.</li>
            <li>Leave it running. It shows up here as &ldquo;On now&rdquo;.</li>
          </ol>
          <p className="text-[11px] text-muted">This code is shown once. Anyone with it can run work for your account, so don't share it.</p>
        </div>
      ) : (
        <div className="flex gap-2">
          <input className="input flex-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this PC, e.g. Office PC" />
          <button disabled={pending} onClick={() => start(async () => { const r = await addHelperAction(name); setMade({ name: r.name, token: r.token }); setCopied(false); })} className="btn btn-primary min-h-11 shrink-0 px-4 text-[14px]">Connect a PC</button>
        </div>
      )}
    </section>
  );
}
