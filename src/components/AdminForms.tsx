"use client";
import { useActionState, useState, useTransition } from "react";
import { createBeat, createInvite, setMembership, updateOffice } from "@/app/actions";
import type { Office } from "@/db/schema";

export function InviteForm({ beats }: { beats: { id: number; name: string }[] }) {
  const [state, action, pending] = useActionState(createInvite, undefined);
  const [copied, setCopied] = useState(false);
  const link = state?.ok && typeof window !== "undefined" ? `${window.location.origin}/invite/${state.ok}` : "";
  return (
    <form action={action} className="card flex flex-col gap-3 p-3.5">
      <div className="grid grid-cols-2 gap-2">
        <input className="input" name="name" placeholder="Full name" required />
        <input className="input" name="email" type="email" placeholder="Email" required />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <select className="input" name="beatId">{beats.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <select className="input" name="role"><option value="officer">Beat Officer</option><option value="admin">Admin</option></select>
      </div>
      {state?.error ? <p className="text-sm text-red-700">{state.error}</p> : null}
      {link ? (
        <div className="flex flex-col gap-2 rounded-xl bg-brand-wash p-3">
          <span className="text-[12px] font-semibold text-brand">Invite link (works once, 7 days)</span>
          <code className="break-all text-[12px]">{link}</code>
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost h-9 flex-1 text-[13px]" onClick={() => { navigator.clipboard.writeText(link); setCopied(true); }}>{copied ? "Copied" : "Copy link"}</button>
            <a className="btn btn-primary h-9 flex-1 text-[13px]" href={`https://wa.me/?text=${encodeURIComponent(`Join our beat on Beat App: ${link}`)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
          </div>
        </div>
      ) : null}
      <button className="btn btn-primary" disabled={pending}>{pending ? "Creating…" : "Create invite link"}</button>
    </form>
  );
}

export function BeatForm() {
  const [state, action, pending] = useActionState(createBeat, undefined);
  return (
    <form action={action} className="flex gap-2">
      <input className="input" name="name" placeholder="New beat name, e.g. Beat E" />
      <button className="btn btn-ghost" disabled={pending}>Add</button>
      {state?.error ? <span className="text-sm text-red-700">{state.error}</span> : null}
    </form>
  );
}

export function MemberToggle({ beatId, userId, member }: { beatId: number; userId: number; member: boolean }) {
  const [on, setOn] = useState(member);
  const [pending, start] = useTransition();
  return (
    <button aria-label={on ? "Remove from beat" : "Add to beat"} disabled={pending} onClick={() => start(async () => { setOn(!on); await setMembership(beatId, userId, !on); })}
      className={`flex h-6 w-10 rounded-full p-0.5 ${on ? "justify-end bg-brand" : "justify-start bg-[#C9CFC8]"}`}>
      <span className="h-5 w-5 rounded-full bg-white" />
    </button>
  );
}

export function OfficeForm({ office }: { office: Office }) {
  const [state, action, pending] = useActionState(updateOffice, undefined);
  return (
    <form action={action} className="card flex flex-col gap-3 p-3.5">
      <label className="flex flex-col gap-1"><span className="label">Office name (printed)</span><input className="input" name="name" defaultValue={office.name} /></label>
      <label className="flex flex-col gap-1"><span className="label">Address lines</span><textarea className="input" name="addressLines" rows={2} defaultValue={office.addressLines} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1"><span className="label">Phone</span><input className="input" name="phone" defaultValue={office.phone} /></label>
        <label className="flex flex-col gap-1"><span className="label">Next serial no.</span><input className="input" name="nextRef" type="number" defaultValue={office.nextRef} /></label>
      </div>
      <label className="flex flex-col gap-1"><span className="label">Ref. no. prefix</span><input className="input" name="refPrefix" defaultValue={office.refPrefix} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1"><span className="label">Final reminder wording</span>
          <select className="input" name="templateSet" defaultValue={office.templateSet}><option value="lahore">Lahore</option><option value="karimabad">Karimabad (Karachi)</option></select>
        </label>
        <label className="flex flex-col gap-1"><span className="label">Default signatory</span><input className="input" name="signatoryDefault" defaultValue={office.signatoryDefault} /></label>
      </div>
      {state?.error ? <p className="text-sm text-red-700">{state.error}</p> : state?.ok ? <p className="text-sm text-brand">{state.ok}</p> : null}
      <button className="btn btn-primary" disabled={pending}>{pending ? "Saving…" : "Save office"}</button>
    </form>
  );
}
