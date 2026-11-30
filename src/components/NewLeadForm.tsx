"use client";
import { useActionState, useState } from "react";
import { createLeadAction } from "@/app/actions";

export function NewLeadForm({ campaigns }: { campaigns: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState(createLeadAction, undefined);
  const dupe = state?.error?.startsWith("Possible duplicate");
  const [force] = useState("1");
  return (
    <form action={action} className="mx-5 flex flex-col gap-3.5 lg:card lg:mx-0 lg:p-6">
      <label className="flex flex-col gap-1.5"><span className="label">List</span>
        <select name="campaignId" className="input">{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      </label>
      <label className="flex flex-col gap-1.5"><span className="label">Business name *</span><input name="name" className="input" required autoFocus /></label>
      <label className="flex flex-col gap-1.5"><span className="label">Building / market</span><input name="location" className="input" placeholder="e.g. Al Hafeez Heights" /></label>
      <label className="flex flex-col gap-1.5"><span className="label">Address</span><textarea name="address" className="input" rows={2} placeholder="Office no., floor, road" /></label>
      <label className="flex flex-col gap-1.5"><span className="label">Area</span><input name="area" className="input" placeholder="e.g. Gulberg III" /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1.5"><span className="label">Contact person</span><input name="contactPerson" className="input" /></label>
        <label className="flex flex-col gap-1.5"><span className="label">Phone</span><input name="phones" type="tel" className="input" /></label>
      </div>
      <label className="flex flex-col gap-1.5"><span className="label">IPs (insured persons / employees)</span><input name="insuredPersons" type="number" inputMode="numeric" min={0} className="input" placeholder="e.g. 12" /></label>
      {dupe ? <input type="hidden" name="force" value={force} /> : null}
      {state?.error ? <p className={`text-sm font-medium ${dupe ? "text-amber-800" : "text-red-700"}`}>{state.error}</p> : null}
      <button className="btn btn-primary" disabled={pending}>{pending ? "Saving…" : dupe ? "Add anyway" : "Add business"}</button>
    </form>
  );
}
