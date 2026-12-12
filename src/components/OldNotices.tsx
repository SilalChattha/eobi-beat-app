"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "./ui";
import { Icon } from "./Icon";
import { DispatchList } from "./DispatchList";
import { ReprintOptions, reprintQuery, useReprintOptions, type ReprintDefaults } from "./ReprintOptions";
import { saveBackfillAction } from "@/app/notices/actions";
import { LETTERS, type LetterKey } from "@/lib/constants";
import { dmy } from "@/lib/dates";
import { pdfView } from "@/lib/pdfLink";

type Row = { type: LetterKey; label: string; onRecord: { date: string; ref: string } | null; date: string; ref: string };
type Plan = { lead: { id: number; name: string; status: string }; prefix: string; today: string; lastUsed: number; rows: Row[] };

const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const num = (r: string) => { const m = /(\d+)\s*$/.exec(r); return m ? Number(m[1]) : NaN; };
const colorOf = (k: LetterKey) => LETTERS.find((l) => l.key === k)!.color;

/**
 * Old notices for one business, all at once: the four letters with suggested past dates and ref. nos.
 * (from the region's own register, never a run of numbers). Change any of them, cross out the ones that
 * weren't sent, and they go on record without touching the office's dispatch serial.
 */
export function OldNotices({ plan, reprint }: { plan: Plan; reprint: ReprintDefaults }) {
  const router = useRouter();
  const back = `/leads/${plan.lead.id}`;
  const [rows, setRows] = useState(plan.rows.map((r) => ({ ...r, on: !r.onRecord })));
  const [ropts, setRopts] = useReprintOptions(reprint);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [made, setMade] = useState<number[] | null>(null);
  const set = (k: LetterKey, p: Partial<(typeof rows)[number]>) => setRows((rs) => rs.map((r) => (r.type === k ? { ...r, ...p } : r)));

  const todo = rows.filter((r) => !r.onRecord);
  const chosen = todo.filter((r) => r.on);

  // per-letter problems (block saving) and cautions (just a note)
  const checks = useMemo(() => {
    const live = rows.filter((r) => r.onRecord || r.on).map((r) => ({ type: r.type, d: r.onRecord?.date ?? r.date, ref: r.onRecord?.ref ?? r.ref }));
    const out = new Map<LetterKey, { error?: string; note?: string; gap?: string }>();
    live.forEach((x, i) => {
      const prev = live[i - 1];
      const row = rows.find((r) => r.type === x.type)!;
      const o: { error?: string; note?: string; gap?: string } = {};
      if (!row.onRecord) {
        if (!x.d) o.error = "Pick a date.";
        else if (x.d > plan.today) o.error = "That date is in the future.";
        else if (prev && x.d < prev.d) o.error = `Dated before the ${rows.find((r) => r.type === prev.type)!.label}.`;
        else if (!x.ref.trim()) o.error = "Enter the ref. no.";
        else {
          const notes: string[] = [];
          if (prev && days(prev.d, x.d) <= 3) notes.push(days(prev.d, x.d) === 0 ? "same day as the letter before" : `only ${days(prev.d, x.d)} day${days(prev.d, x.d) === 1 ? "" : "s"} after the letter before`);
          const n = num(x.ref);
          if (prev && num(prev.ref) > n) notes.push(`ref. no. is lower than the ${rows.find((r) => r.type === prev.type)!.label}'s, though it's dated later`);
          const next = live.filter((y) => y.type !== x.type && Math.abs(num(y.ref) - n) === 1);
          if (next.length) notes.push(`ref. no. is right next to the ${rows.find((r) => r.type === next[0].type)!.label}'s`);
          if (n > plan.lastUsed) notes.push(`ref. no. is past your register's last number (${plan.lastUsed}), so the next new notice would continue after it`);
          if (notes.length) o.note = notes.join("; ").replace(/^./, (c) => c.toUpperCase());
        }
      }
      if (prev && x.d && prev.d && x.d >= prev.d) o.gap = `${days(prev.d, x.d)} days after the ${rows.find((r) => r.type === prev.type)!.label}`;
      out.set(x.type, o);
    });
    return out;
  }, [rows, plan.today, plan.lastUsed]);
  const blocked = chosen.some((r) => checks.get(r.type)?.error);

  const save = async () => {
    setBusy(true); setErr("");
    const r = await saveBackfillAction(plan.lead.id, { items: chosen.map((x) => ({ type: x.type, issueDate: x.date, refNo: x.ref.trim() })) });
    setBusy(false);
    if (r.error) setErr(r.error);
    else { setMade(r.ids ?? []); router.refresh(); }
  };

  if (made) {
    const q = reprintQuery(ropts, reprint.hasSignature);
    const src = `/api/notices/reprint?ids=${made.join(",")}${q ? `&${q}` : ""}`;
    return (
      <div className="flex flex-col gap-3 pb-10">
        <PageHeader title="Old notices added" sub={plan.lead.name} back={back} />
        <div className="mx-4 flex flex-col gap-3 lg:mx-0">
          <div className="card flex flex-col gap-2 p-4">
            <span className="flex items-center gap-2 text-[15px] font-semibold"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#E3F1E7] text-[#1F6B3A]"><Icon name="check" size={16} /></span>{made.length} old notice{made.length === 1 ? "" : "s"} on record</span>
            <div className="flex flex-col gap-1">
              {chosen.map((r) => (
                <span key={r.type} className="flex items-baseline gap-2 text-[13px]"><span className="h-2 w-2 shrink-0 self-center rounded-full" style={{ background: colorOf(r.type) }} /><span className="shrink-0 whitespace-nowrap font-semibold">{r.label}</span><span className="min-w-0 text-muted">Ref {r.ref} · {dmy(r.date)}</span></span>
              ))}
            </div>
            <p className="text-[12px] text-muted">Your dispatch serial wasn&apos;t changed — the next new notice still gets the next number.</p>
          </div>
          <ReprintOptions d={reprint} o={ropts} set={setRopts} collapsible />
          <div className="flex flex-wrap gap-2">
            <Link href={pdfView(src, `Old notices - ${plan.lead.name}`, back)} className="btn btn-primary min-h-11 flex-1 gap-1.5"><Icon name="doc" size={16} />Open PDF</Link>
            <DispatchList ids={made} className="btn btn-ghost min-h-11 flex-1 gap-1.5" />
          </div>
          <Link href={back} className="btn btn-ghost min-h-11">Back to the business</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 pb-28">
      <PageHeader title="Add old notices" sub={plan.lead.name} back={back} />
      <div className="mx-4 flex flex-col gap-3 lg:mx-0">
        <p className="text-[13px] text-muted">For letters sent before this business was in the app. Dates and ref. nos. are filled in from your region&apos;s register around those days — change any of them, and cross out the letters that weren&apos;t sent.</p>

        {!todo.length ? (
          <div className="card p-4 text-[14px]">All four notices are already on record for this business.</div>
        ) : rows.map((r) => {
          const c = checks.get(r.type) ?? {};
          if (r.onRecord) {
            return (
              <div key={r.type} className="flex items-center gap-2.5 rounded-xl border border-line bg-paper px-3.5 py-3">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colorOf(r.type) }} />
                <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold">{r.label}</span><span className="block text-[12px] text-muted">Already on record · Ref {r.onRecord.ref} · {dmy(r.onRecord.date)}</span></span>
              </div>
            );
          }
          if (!r.on) {
            return (
              <div key={r.type} className="flex items-center gap-2.5 rounded-xl border border-dashed border-edge px-3.5 py-3">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#C9CFC8]" />
                <span className="min-w-0 flex-1 text-[14px] text-muted line-through">{r.label}</span>
                <button onClick={() => set(r.type, { on: true })} className="text-[13px] font-semibold text-brand">Add back</button>
              </div>
            );
          }
          return (
            <div key={r.type} className={`card flex flex-col gap-2.5 p-3.5 ${c.error ? "ring-1 ring-[#E3B4B4]" : ""}`}>
              <div className="flex items-center gap-2.5">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colorOf(r.type) }} />
                <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">{r.label}</span>{c.gap ? <span className="block text-[12px] text-muted">{c.gap}</span> : null}</span>
                <button onClick={() => set(r.type, { on: false })} aria-label={`Don't add the ${r.label}`} className="flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-paper"><Icon name="x" size={18} /></button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="label">Date</span>
                  <input type="date" value={r.date} max={plan.today} onChange={(e) => set(r.type, { date: e.target.value })} className="input min-h-11" aria-label={`${r.label} date`} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="label">Ref. no.</span>
                  <span className="flex items-center rounded-xl border border-edge bg-white focus-within:border-brand">
                    {plan.prefix ? <span className="max-w-[45%] truncate pl-3 text-[12px] text-muted" title={plan.prefix}>{plan.prefix}</span> : null}
                    <input inputMode="numeric" value={r.ref} onChange={(e) => set(r.type, { ref: e.target.value })} className="min-h-11 w-full min-w-0 rounded-xl bg-transparent px-2 text-[15px] font-semibold outline-none" aria-label={`${r.label} ref no`} />
                  </span>
                </label>
              </div>
              {c.error ? <p className="text-[12px] font-semibold text-[#B42323]">{c.error}</p> : c.note ? <p className="text-[12px] text-[#7A4300]">{c.note} — fine if that&apos;s what happened.</p> : null}
            </div>
          );
        })}

        {err ? <p className="rounded-xl bg-[#FDECEC] px-3 py-2 text-[13px] font-semibold text-[#B42323]">{err}</p> : null}
      </div>

      {todo.length ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white/95 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 backdrop-blur lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:p-0">
          <button onClick={save} disabled={busy || blocked || !chosen.length} className="btn btn-primary min-h-12 w-full text-[15px]">
            {busy ? "Adding…" : chosen.length ? `Add ${chosen.length} old notice${chosen.length === 1 ? "" : "s"}` : "Nothing chosen"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
