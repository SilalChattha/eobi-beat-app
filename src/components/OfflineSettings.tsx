"use client";
import { useEffect, useState } from "react";
import { getMeta, localDb, setMeta, type LHeld } from "@/lib/local/db";
import { useSync } from "@/lib/local/status";
import { syncNow } from "@/lib/local/sync";
import { timeAgo } from "@/lib/dates";
import { Icon } from "./Icon";

type Info = { leads: number; notices: number; dir: number; dirTotal: number; mb: number | null; held: LHeld[]; offices: { id: number; name: string; refPrefix: string }[] };

/** Settings → Offline: what's saved on this phone, the ref nos. it holds for offline notices, and sync controls. */
export function OfflineSettings() {
  const s = useSync();
  const [info, setInfo] = useState<Info | null>(null);
  const [busy, setBusy] = useState(""); const [msg, setMsg] = useState("");
  const load = async () => {
    const db = await localDb(); const m = await getMeta();
    const [leads, notices, dir, offices] = await Promise.all([db.count("leads"), db.count("notices"), db.count("dir"), db.getAll("offices")]);
    const est = await navigator.storage?.estimate?.().catch(() => null);
    setInfo({ leads, notices, dir, dirTotal: m.directories.find((d) => d.id === 1)?.total ?? 0, mb: est?.usage ? est.usage / 1e6 : null, held: m.held, offices });
  };
  useEffect(() => {
    void load();
    navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear the saved copy when space runs low
    const f = () => void load();
    window.addEventListener("beat-local-changed", f);
    return () => window.removeEventListener("beat-local-changed", f);
  }, []);

  const refs = async (body: object, done: string) => {
    setBusy(JSON.stringify(body)); setMsg("");
    try {
      const r = await fetch("/api/sync/refs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      await setMeta({ held: j.held });
      setMsg(typeof j.rolledBack === "number" ? (j.rolledBack ? `${j.rolledBack} numbers went back to the office serial.` : "Given back. Numbers already passed by the office serial stay unused.") : done);
      await load();
    } catch (e) { setMsg((e as Error).message || "Needs a connection."); }
    finally { setBusy(""); }
  };

  return (
    <section className="mx-4 mt-6 flex flex-col gap-3 lg:mx-0">
      <h2 className="font-display text-[17px] font-semibold">Offline</h2>
      <div className="card flex flex-col gap-3 p-4">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-tint text-brand"><Icon name="wifiOff" size={18} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold">Your beats are saved on this phone</span>
            <span className="block text-[12px] leading-snug text-muted">Lists, businesses, visits, the directory check and notices work without a connection. Changes sync by themselves.</span>
          </span>
        </div>
        {info ? (
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat n={info.leads.toLocaleString()} l="businesses" />
            <Stat n={info.notices.toLocaleString()} l="letters" />
            <Stat n={info.dirTotal ? `${Math.min(100, Math.round((info.dir / info.dirTotal) * 100))}%` : "—"} l={info.dirTotal ? `EOBI directory (${info.dir.toLocaleString()})` : "no EOBI directory yet"} />
          </div>
        ) : null}
        <p className="text-[12px] text-muted">{s.lastSync ? `Last synced ${timeAgo(s.lastSync)}` : "Not synced yet"}{info?.mb ? ` · ${info.mb.toFixed(1)} MB on this phone` : ""}{s.waiting ? ` · ${s.waiting} waiting` : ""}</p>
        <div className="flex gap-2">
          <button onClick={() => void syncNow()} disabled={s.syncing} className="btn btn-primary min-h-11 flex-1">{s.syncing ? "Syncing…" : "Sync now"}</button>
          <button onClick={async () => { await setMeta({ cursor: null, dirDone: {}, dirAfter: {} }); const db = await localDb(); await db.clear("dir"); void syncNow(); }} disabled={s.syncing} className="btn btn-ghost min-h-11 flex-1">Download again</button>
        </div>
      </div>

      <div className="card flex flex-col gap-3 p-4">
        <span className="text-[14px] font-semibold">Ref. nos. for offline notices</span>
        <span className="text-[12px] leading-snug text-muted">Taken from the office serial now, so notices issued with no connection get real numbers. Unused ones can be given back.</span>
        {info?.held.length ? info.held.map((h) => {
          const o = info.offices.find((x) => x.id === h.officeId);
          const free = h.last - h.first + 1 - h.used.length;
          return (
            <div key={h.id} className="flex items-center gap-2 rounded-xl bg-paper px-3 py-2">
              <span className="min-w-0 flex-1 text-[13px]"><b>{h.first}–{h.last}</b> · {free} free<span className="block text-[11px] text-muted">{o?.name ?? ""}</span></span>
              <button disabled={!!busy || !s.online} onClick={() => void refs({ action: "return", id: h.id }, "")} className="btn btn-ghost min-h-9 px-3 text-[12px]">Give back unused</button>
            </div>
          );
        }) : <p className="text-[13px] text-soft">None held.</p>}
        {info?.offices.map((o) => (
          <div key={o.id} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{info.offices.length > 1 ? o.name : "Hold"}</span>
            {[10, 20, 50].map((n) => <button key={n} disabled={!!busy || !s.online} onClick={() => void refs({ action: "reserve", officeId: o.id, count: n }, `${n} numbers held on this phone.`)} className="btn btn-ghost min-h-9 px-3 text-[12px]">{n}</button>)}
          </div>
        ))}
        {!s.online ? <p className="text-[12px] text-[#7A4300]">Holding or giving back numbers needs a connection.</p> : null}
        {msg ? <p className="text-[12px] text-soft">{msg}</p> : null}
      </div>
    </section>
  );
}

function Stat({ n, l }: { n: string; l: string }) {
  return <div className="rounded-xl bg-paper px-2 py-2"><div className="font-display text-[18px] font-semibold">{n}</div><div className="text-[11px] text-muted">{l}</div></div>;
}
