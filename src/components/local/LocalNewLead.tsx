"use client";
import { useState } from "react";
import { saveNewLead } from "@/lib/local/actions";
import type { LocalData } from "@/lib/local/views";
import { BackButton } from "@/components/BackButton";

/** Add a business found in the field, with no connection. It's created on the server when the phone syncs. */
export function LocalNewLead({ d, campaignId }: { d: LocalData; campaignId?: number }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [dupe, setDupe] = useState<string[] | null>(null);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? "").trim();
    if (v("name").length < 2) { setErr("Enter the business name."); return; }
    // same duplicate check as online: same name, or same phone, in this list's beat
    const camp = d.campaigns.find((c) => c.id === Number(v("campaignId")));
    const digits = v("phones").replace(/\D/g, "").slice(-7);
    const same = d.leads.filter((l) => l.beatId === camp?.beatId && (l.name.toLowerCase() === v("name").toLowerCase() || (digits.length >= 7 && l.phones.replace(/\D/g, "").includes(digits))));
    if (same.length && !dupe) { setDupe(same.map((l) => l.name)); return; }
    setBusy(true);
    const r = await saveNewLead({ campaignId: Number(v("campaignId")), name: v("name"), phones: v("phones"), address: v("address"), location: v("location"), area: v("area"), contactPerson: v("contactPerson"), insuredPersons: v("insuredPersons") });
    if (r.error) { setErr(r.error); setBusy(false); return; }
    location.assign(`/local?u=${encodeURIComponent(`/leads/${r.leadId}`)}`);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 px-4 pb-10 pt-3 lg:px-0">
      <div className="flex items-center gap-2"><BackButton href="/leads" /><h1 className="font-display text-xl font-semibold">Add a business</h1></div>
      <p className="rounded-xl bg-[#FFF8E8] px-3 py-2 text-[13px] text-[#7A4300]">Saved on this phone; it&apos;s added for the team as soon as there&apos;s a connection.</p>
      <label className="flex flex-col gap-1.5"><span className="label">List</span>
        <select name="campaignId" defaultValue={campaignId ?? d.campaigns[0]?.id} className="input">{d.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label className="flex flex-col gap-1.5"><span className="label">Business name *</span><input name="name" className="input" required autoFocus onChange={() => setDupe(null)} /></label>
      <label className="flex flex-col gap-1.5"><span className="label">Building / market</span><input name="location" className="input" placeholder="e.g. Al Hafeez Heights" /></label>
      <label className="flex flex-col gap-1.5"><span className="label">Address</span><textarea name="address" className="input" rows={2} placeholder="Office no., floor, road" /></label>
      <label className="flex flex-col gap-1.5"><span className="label">Area</span><input name="area" className="input" placeholder="e.g. Gulberg III" /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1.5"><span className="label">Contact person</span><input name="contactPerson" className="input" /></label>
        <label className="flex flex-col gap-1.5"><span className="label">Phone</span><input name="phones" type="tel" className="input" onChange={() => setDupe(null)} /></label>
      </div>
      <label className="flex flex-col gap-1.5"><span className="label">IPs (insured persons / employees)</span><input name="insuredPersons" type="number" inputMode="numeric" min={0} className="input" placeholder="e.g. 12" /></label>
      {dupe ? <p className="rounded-xl bg-[#FFF8E8] px-3 py-2 text-[13px] text-[#7A4300]">Possible duplicate: {dupe.join(", ")}. Tap Add again to add anyway.</p> : null}
      {err ? <p className="text-[13px] font-medium text-red-700">{err}</p> : null}
      <button disabled={busy} className="btn btn-primary min-h-12">{busy ? "Adding…" : "Add business"}</button>
    </form>
  );
}
