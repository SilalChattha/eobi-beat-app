"use client";
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { controlSearchAction, startSearchAction } from "@/app/finder/actions";
import { jobState, MODE_LABEL, SECTOR_LABEL, STEP_LABEL, type JobView } from "@/lib/finder";
import { MapPicker, parseLocation } from "./MapPicker";
import { Icon } from "./Icon";
import { timeAgo } from "@/lib/dates";

export const TONE: Record<string, string> = {
  run: "bg-[#DCF5E5] text-[#0B5A33]", wait: "bg-[#FFF1D6] text-[#7A4300]", idle: "bg-[#EEF1ED] text-soft", bad: "bg-[#FFE4DE] text-[#9A2A1C]", good: "bg-[#E6F0FA] text-[#1D4F80]",
};

export function JobControls({ j, compact }: { j: JobView; compact?: boolean }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const act = (w: "pause" | "resume" | "stop" | "recheck" | "delete") => start(async () => { await controlSearchAction(j.id, w); router.refresh(); });
  const running = j.status === "running" || j.status === "queued";
  const cls = `btn min-h-9 gap-1.5 px-3 text-[13px] ${compact ? "btn-ghost" : "btn-ghost"}`;
  return (
    <div className="flex flex-wrap gap-2" onClick={(e) => e.preventDefault()}>
      {running && j.wanted === "run" ? <button disabled={pending} onClick={() => act("pause")} className={cls}><Icon name="pause" size={14} />Pause</button> : null}
      {["paused", "stopped", "error"].includes(j.status) || (running && j.wanted !== "run") ? <button disabled={pending} onClick={() => act("resume")} className="btn btn-primary min-h-9 gap-1.5 px-3 text-[13px]"><Icon name="play" size={14} />Resume</button> : null}
      {running && j.wanted !== "stop" ? <button disabled={pending} onClick={() => act("stop")} className={cls}><Icon name="stop" size={13} />Stop</button> : null}
      {j.status === "done" && j.params.cba && !compact ? <button disabled={pending} onClick={() => act("recheck")} className={cls}>Check CBA again</button> : null}
      {!running && !compact ? <button disabled={pending} onClick={() => { if (confirm("Delete this search and its results? Businesses already added to lists stay.")) act("delete"); }} className="btn min-h-9 px-3 text-[13px] text-muted">Delete</button> : null}
    </div>
  );
}

export function JobProgress({ j }: { j: JobView }) {
  const p = j.progress;
  const pct = p.total ? Math.round(((p.done ?? 0) / p.total) * 100) : null;
  if (!["running", "queued", "paused", "stopped"].includes(j.status) || !p.step) return null;
  return (
    <div className="flex flex-col gap-1">
      <div className="h-1.5 overflow-hidden rounded bg-[#E4E8E3]"><div className={`h-full ${j.status === "running" ? "bg-brand" : "bg-[#B8C0B9]"}`} style={{ width: `${pct ?? 5}%` }} /></div>
      <span className="truncate text-[11px] text-muted">{STEP_LABEL[p.step] ?? p.step}{p.total ? ` · ${p.done} of ${p.total}` : ""}{p.note ? ` · ${p.note}` : ""}</span>
    </div>
  );
}

/** Keep the page fresh while anything is moving. */
export function useLivePage(active: boolean, ms = 5000) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, ms);
    return () => clearInterval(t);
  }, [active, ms, router]);
}

export function FinderHome({ jobs, helper }: { jobs: JobView[]; helper: { online: number; cba: boolean; any: boolean } }) {
  const [open, setOpen] = useState(!jobs.length);
  useLivePage(jobs.some((j) => j.status === "running" || j.status === "queued"));
  return (
    <div className="flex flex-col gap-4 px-5 pb-10 lg:max-w-3xl lg:px-0">
      <div className={`flex items-start gap-3 rounded-2xl border p-3.5 ${helper.online ? "border-[#BEE8CC] bg-[#F4FBF6]" : "border-[#F3D9A6] bg-[#FFF8EA]"}`}>
        <Icon name="monitor" size={20} className={helper.online ? "mt-0.5 text-[#0B6B34]" : "mt-0.5 text-[#7A4D00]"} />
        <span className="flex-1 text-[13px] leading-snug">
          {helper.online ? <><b>Office PC is on</b>{helper.cba ? " and on the EOBI network: searches run with CBA checks." : ". It's not on the EOBI network, so CBA checks wait until one is."}</>
            : helper.any ? <><b>The office PC is off.</b> Searches wait and start when it's on. Nothing is lost.</>
            : <><b>Connect an office PC first.</b> Searches run on a PC with the Beat App helper. <Link href="/settings#helper" className="font-semibold text-brand underline">Set it up</Link></>}
        </span>
      </div>
      {open ? <NewSearch onCancel={jobs.length ? () => setOpen(false) : undefined} past={jobs.map((j) => ({ center: j.params.center, radius: j.params.radius }))} /> : (
        <button onClick={() => setOpen(true)} className="btn btn-primary min-h-12 gap-2"><Icon name="plus" size={18} />New search</button>
      )}
      {jobs.length ? (
        <div className="flex flex-col gap-2">
          <span className="label">Searches</span>
          {jobs.map((j) => {
            const st = jobState(j, helper.online > 0);
            return (
              <Link key={j.id} href={`/finder/${j.id}`} className="card flex flex-col gap-2 p-3.5 hover:border-brand">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-semibold">{j.label}</span>
                    <span className="block truncate text-[12px] text-muted">{j.params.sectors.map((s) => SECTOR_LABEL[s] ?? s).join(", ")} · {j.params.radius} m · {timeAgo(j.createdAt)}</span>
                  </span>
                  <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${TONE[st.tone]}`}>{st.label}</span>
                </div>
                <JobProgress j={j} />
                {j.counts.found ? (
                  <span className="text-[12px] text-soft"><b className="text-[#9A2A1C]">{j.counts.leads} likely unregistered</b> · {j.counts.possible} to verify · {j.counts.registered} registered{j.counts.added ? ` · ${j.counts.added} added to lists` : ""}</span>
                ) : null}
                <JobControls j={j} compact />
              </Link>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function NewSearch({ onCancel, past }: { onCancel?: () => void; past: { center: [number, number]; radius: number }[] }) {
  const [center, setCenter] = useState<[number, number] | null>(null);
  const [radius, setRadius] = useState(700);
  const [sectors, setSectors] = useState<string[]>(["it", "bpo"]);
  const [mode, setMode] = useState("standard");
  const [label, setLabel] = useState("");
  const [paste, setPaste] = useState("");
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const go = () => start(async () => {
    if (!center) { setErr("Tap the map to choose where to search."); return; }
    const r = await startSearchAction({ label, center, radius, sectors, mode, cba: true });
    if ("error" in r && r.error) { setErr(r.error); return; }
    if ("id" in r) router.push(`/finder/${r.id}`);
  });
  return (
    <section className="card flex flex-col gap-3 p-3.5">
      <div className="flex items-center justify-between"><span className="text-[15px] font-semibold">New search</span>{onCancel ? <button onClick={onCancel} className="text-[13px] font-semibold text-muted">Cancel</button> : null}</div>
      <MapPicker center={center} radius={radius} onChange={(c) => { setCenter(c); setErr(""); }} circles={past} />
      <div className="flex gap-2">
        <input className="input flex-1 text-[14px]" value={paste} onChange={(e) => { setPaste(e.target.value); const c = parseLocation(e.target.value); if (c) setCenter(c); }} placeholder="…or paste a Google Maps link / coordinates" />
        <button onClick={() => navigator.geolocation?.getCurrentPosition((p) => setCenter([+p.coords.latitude.toFixed(6), +p.coords.longitude.toFixed(6)]))} className="btn btn-ghost min-h-11 shrink-0 gap-1.5 px-3 text-[13px]"><Icon name="pin" size={15} />Here</button>
      </div>
      <p className="text-[12px] text-muted">{center ? `Centre ${center[0].toFixed(5)}, ${center[1].toFixed(5)}. Drag the pin to adjust.` : "Tap the map to drop the centre. Faint circles are earlier searches."}</p>
      <label className="flex flex-col gap-1">
        <span className="label">Radius · {radius >= 1000 ? `${(radius / 1000).toFixed(1)} km` : `${radius} m`}</span>
        <input type="range" min={200} max={3000} step={100} value={radius} onChange={(e) => setRadius(Number(e.target.value))} className="accent-[#0E5A3C]" />
      </label>
      <div className="flex flex-col gap-1.5">
        <span className="label">Look for</span>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(SECTOR_LABEL).map(([k, l]) => (
            <button key={k} onClick={() => setSectors((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))} className={`chip min-h-9 px-3 text-[13px] ${sectors.includes(k) ? "chip-on" : ""}`}>{l}</button>
          ))}
        </div>
      </div>
      <label className="flex flex-col gap-1"><span className="label">Depth</span>
        <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>{Object.entries(MODE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </label>
      <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name it (optional), e.g. MM Alam IT" />
      {err ? <p className="text-[13px] font-medium text-[#9A2A1C]">{err}</p> : null}
      <button onClick={go} disabled={pending || !sectors.length} className="btn btn-primary min-h-12">{pending ? "Starting…" : "Start search"}</button>
      <p className="text-[11px] leading-snug text-muted">Runs on the office PC, paced like a person browsing. You can pause, resume (on any connected PC) or stop it at any time; nothing found so far is lost.</p>
    </section>
  );
}
