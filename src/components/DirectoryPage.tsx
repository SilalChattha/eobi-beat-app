"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DirectoryCheck } from "./DirectoryTools";
import { LiveCheckList, useLiveChecks } from "./LiveChecks";
import { Icon } from "./Icon";
import { niceDate, timeAgo } from "@/lib/dates";
import { decideCbaAction, setRegionsAction } from "@/app/directory/actions";

type Sync = { id: number; full: boolean; status: string; total: number; added: number; changed: number; removed: number; message: string; startedAt: string; finishedAt: string | null; helper: string | null };
type Found = { leadId: number; leadName: string; leadAddress: string; status: string; mainCode: string; subCode: string; name: string; region: string; cbaStatus: string; score: number; foundAt: string; address: string | null; city: string | null; ips: number | null; regDate: string | null };
type Office = { id: number; name: string; code: string; cbaRegions: string[] };

const n = (x: number) => x.toLocaleString("en-PK");
const changes = (s: Sync) => {
  const parts = [s.added ? `${n(s.added)} new` : "", s.changed ? `${n(s.changed)} changed` : "", s.removed ? `${n(s.removed)} gone` : ""].filter(Boolean);
  return parts.length ? parts.join(", ") : "no changes";
};

export function DirectoryPage({ isAdmin, status, found, offices, regions, helpers, cbaOnline }: {
  isAdmin: boolean;
  status: { total: number; ours: number; lastDone: Sync | null; running: Sync | null; history: Sync[] };
  found: Found[]; offices: Office[]; regions: { region: string; n: number; ours: boolean }[];
  helpers: { name: string; cba: boolean; version: string }[]; cbaOnline: boolean;
}) {
  const { checks, ask } = useLiveChecks();
  const has = status.total > 0;
  return (
    <div className="flex flex-col gap-4 px-5 pb-10 lg:max-w-2xl lg:px-0">
      {found.length ? <FoundList found={found} /> : null}
      <DirectoryCheck hasDirectory={has} onLive={(q) => void ask(q)} />
      <LiveCheckList checks={checks} helperOnline={cbaOnline} />
      <StatusCard status={status} helpers={helpers} />
      {has || isAdmin ? <Regions isAdmin={isAdmin} offices={offices} regions={regions} /> : null}
    </div>
  );
}

function StatusCard({ status, helpers }: { status: Parameters<typeof DirectoryPage>[0]["status"]; helpers: { name: string; cba: boolean; version: string }[] }) {
  const [open, setOpen] = useState(false);
  const last = status.lastDone;
  const onNet = helpers.filter((h) => h.cba);
  return (
    <section className="card flex flex-col gap-3 p-3.5">
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E7F0EA] text-brand"><Icon name="shield" size={18} /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">{status.total ? `${n(status.total)} registered employers` : "Not filled yet"}</div>
          <div className="text-[12px] text-muted">
            {status.total ? `${n(status.ours)} in our regions, with addresses${last?.finishedAt ? ` · updated ${timeAgo(last.finishedAt)}${last.helper ? ` by ${last.helper}` : ""}` : ""}` : "It fills itself from CBA once the office PC helper is connected to the CBA database."}
          </div>
        </div>
      </div>
      {status.running ? (
        <div className="rounded-xl bg-[#EEF6F1] px-3 py-2 text-[13px] text-[#0B5A33]">
          <b>Updating from CBA now</b>{status.running.helper ? ` on ${status.running.helper}` : ""}: {status.running.full ? "a full pass" : "checking for changes"}, started {timeAgo(status.running.startedAt)}.
        </div>
      ) : null}
      {last ? <p className="text-[13px] text-soft">Last pass{last.full ? " (full)" : ""}: {changes(last)}.</p> : null}
      <p className="text-[12px] leading-snug text-muted">
        {onNet.length ? <>On the EOBI network now: <b className="text-soft">{onNet.map((h) => h.name).join(", ")}</b>. </> : helpers.length ? "An office PC is on, but not on the EOBI network. " : "No office PC is on right now. "}
        The helper on an office PC reads CBA&apos;s database whenever it&apos;s on the EOBI network, sends only what changed, and flags businesses on your lists that it finds registered.
        {!status.total ? <> To connect it, run <b className="text-soft">start_helper.bat --db</b> on that PC (helper 1.2).</> : null}
      </p>
      {status.history.length ? (
        <>
          <button onClick={() => setOpen(!open)} className="self-start text-[12px] font-semibold text-brand">{open ? "Hide history" : "History"}</button>
          {open ? (
            <div className="overflow-hidden rounded-xl border border-line text-[12px]">
              {status.history.map((h) => (
                <div key={h.id} className="flex items-center gap-2 border-b border-[#F1F3F0] px-3 py-2 last:border-0">
                  <span className="w-28 shrink-0 text-muted">{niceDate((h.finishedAt ?? h.startedAt).slice(0, 10))}</span>
                  <span className="min-w-0 flex-1 text-soft">{h.status === "reset" ? h.message || "Regions changed" : h.status === "running" ? "Running…" : h.status === "error" ? `Stopped: ${h.message || "error"}` : `${h.full ? "Full pass, " : ""}${changes(h)}`}</span>
                  <span className="shrink-0 text-muted">{h.helper ?? ""}</span>
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/** Businesses on our lists the helper found registered in CBA: the officer says yes or no. */
export function FoundList({ found }: { found: Found[] }) {
  const [gone, setGone] = useState<Record<number, "yes" | "no">>({});
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const left = found.filter((f) => !gone[f.leadId]);
  const decide = (f: Found, yes: boolean) => start(async () => {
    const r = await decideCbaAction(f.leadId, yes);
    if ("error" in r && r.error) { setErr(r.error); return; }
    setGone((g) => ({ ...g, [f.leadId]: yes ? "yes" : "no" }));
    router.refresh();
  });
  return (
    <section id="found" className="card flex flex-col gap-2.5 p-3.5">
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#DCF5E5] text-[#0B5A33]"><Icon name="check" size={18} /></span>
        <div><div className="text-[15px] font-semibold">Found in CBA</div><div className="text-[12px] text-muted">{left.length ? `${left.length} business${left.length === 1 ? "" : "es"} on your lists look registered. Confirm each one.` : "All done."}</div></div>
      </div>
      {err ? <p className="text-[12px] text-[#9A2A1C]">{err}</p> : null}
      {left.map((f) => (
        <div key={f.leadId} className="flex flex-col gap-2 rounded-xl border border-line p-3">
          <Link href={`/leads/${f.leadId}`} className="text-[14px] font-semibold text-ink">{f.leadName}</Link>
          {f.leadAddress ? <span className="-mt-1.5 text-[12px] text-muted">{f.leadAddress}</span> : null}
          <div className="rounded-lg bg-[#F4F8F5] px-2.5 py-2 text-[12px] leading-snug text-soft">
            CBA: <b className="text-ink">{f.name}</b> · code <b className="text-ink">{f.mainCode}{f.subCode ? `/${f.subCode}` : ""}</b>
            {f.region ? ` · ${f.region}` : ""}{f.cbaStatus ? ` · ${f.cbaStatus}` : ""}{f.ips != null ? ` · ${f.ips} IPs` : ""}{f.regDate ? ` · since ${f.regDate}` : ""}
            {f.address || f.city ? <span className="block text-muted">{[f.address, f.city].filter(Boolean).join(", ")}</span> : null}
          </div>
          <div className="flex gap-2">
            <button disabled={pending} onClick={() => decide(f, true)} className="btn btn-primary min-h-9 flex-1 px-3 text-[13px]">Yes, it&apos;s registered</button>
            <button disabled={pending} onClick={() => decide(f, false)} className="btn btn-ghost min-h-9 flex-1 px-3 text-[13px]">Not this one</button>
          </div>
        </div>
      ))}
    </section>
  );
}

function Regions({ isAdmin, offices, regions }: { isAdmin: boolean; offices: Office[]; regions: { region: string; n: number; ours: boolean }[] }) {
  const [edit, setEdit] = useState<number | null>(null);
  const [pick, setPick] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const shown = useMemo(() => regions.filter((r) => r.region.toLowerCase().includes(q.toLowerCase())), [regions, q]);
  const ours = regions.filter((r) => r.ours);
  return (
    <section className="card flex flex-col gap-2.5 p-3.5">
      <div className="text-[15px] font-semibold">Our regions</div>
      <p className="-mt-1.5 text-[12px] text-muted">Addresses and details are kept for these regions, and phones keep them for checking with no signal. Other regions keep names and codes only.</p>
      <div className="flex flex-wrap gap-1.5">
        {ours.length ? ours.map((r) => <span key={r.region} className="rounded-full bg-[#E7F0EA] px-2.5 py-1 text-[12px] font-semibold text-[#0B5A33]">{r.region || "(no region)"} · {n(r.n)}</span>)
          : <span className="text-[12px] text-muted">{regions.length ? "None picked yet." : "Regions appear after the first update from CBA."}</span>}
      </div>
      {isAdmin ? offices.map((o) => (
        <div key={o.id} className="flex flex-col gap-2 border-t border-line pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px]"><b>{o.code}</b> {o.name}: {o.cbaRegions.length ? o.cbaRegions.join(", ") : <span className="text-muted">matched by name</span>}</span>
            {regions.length ? <button onClick={() => { setEdit(edit === o.id ? null : o.id); setPick(o.cbaRegions); setErr(""); }} className="text-[12px] font-semibold text-brand">{edit === o.id ? "Close" : "Change"}</button> : null}
          </div>
          {edit === o.id ? (
            <div className="flex flex-col gap-2">
              <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search regions" />
              <div className="max-h-64 overflow-auto rounded-xl border border-line">
                {shown.map((r) => (
                  <label key={r.region} className="flex items-center gap-2.5 border-b border-[#F1F3F0] px-3 py-2 text-[13px] last:border-0">
                    <input type="checkbox" checked={pick.includes(r.region)} onChange={(e) => setPick(e.target.checked ? [...pick, r.region] : pick.filter((x) => x !== r.region))} />
                    <span className="flex-1">{r.region || "(no region)"}</span><span className="text-muted">{n(r.n)}</span>
                  </label>
                ))}
              </div>
              {err ? <p className="text-[12px] text-[#9A2A1C]">{err}</p> : null}
              <button disabled={pending} onClick={() => start(async () => {
                const r = await setRegionsAction(o.id, pick);
                if ("error" in r && r.error) { setErr(r.error); return; }
                setEdit(null); router.refresh();
              })} className="btn btn-primary min-h-9 self-start px-4 text-[13px]">Save</button>
              <p className="text-[11px] text-muted">After saving, the next update from CBA sends everything again so the new regions&apos; addresses fill in.</p>
            </div>
          ) : null}
        </div>
      )) : null}
    </section>
  );
}
