"use client";
import { useActionState, useEffect, useState, useTransition } from "react";
import { createBeat, createInvite, createRegion, createResetLink, renameBeat, updateOffice, updateOfficer } from "@/app/actions";
import type { Office } from "@/db/schema";
import { Avatar } from "./ui";
import { Icon } from "./Icon";

type Region = { id: number; name: string; code: string };
type BeatLite = { id: number; name: string; officeId: number };

/* ---------------- regions ---------------- */

function OfficeFields({ office }: { office?: Office }) {
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-2">
        <label className="flex flex-col gap-1"><span className="label">Region / office name (printed)</span><input className="input" name="name" defaultValue={office?.name ?? ""} placeholder="Regional Office Lahore South" required /></label>
        <label className="flex flex-col gap-1"><span className="label">Code</span><input className="input uppercase" name="code" defaultValue={office?.code ?? ""} placeholder="LHRS" required /></label>
      </div>
      <label className="flex flex-col gap-1"><span className="label">Address lines</span><textarea className="input" name="addressLines" rows={2} defaultValue={office?.addressLines ?? ""} required /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1"><span className="label">Phone</span><input className="input" name="phone" defaultValue={office?.phone ?? ""} required /></label>
        <label className="flex flex-col gap-1"><span className="label">Next dispatch no.</span><input className="input" name="nextRef" type="number" min={1} defaultValue={office?.nextRef ?? 1} required /></label>
      </div>
      <label className="flex flex-col gap-1"><span className="label">Ref. no. prefix</span><input className="input" name="refPrefix" defaultValue={office?.refPrefix ?? "EOBI/RO/"} required /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1"><span className="label">3rd Notice wording</span>
          <select className="input" name="templateSet" defaultValue={office?.templateSet ?? "lahore"}><option value="lahore">Lahore</option><option value="karimabad">Karimabad (Karachi)</option></select>
        </label>
        <label className="flex flex-col gap-1"><span className="label">Default signatory</span><input className="input" name="signatoryDefault" defaultValue={office?.signatoryDefault ?? "REGIONAL HEAD"} required /></label>
      </div>
    </>
  );
}

export function RegionCard({ office, beats, officerCount }: { office: Office; beats: { id: number; name: string; members: { id: number; name: string; color: string }[] }[]; officerCount: number }) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(updateOffice, undefined);
  const [beatState, beatAction, beatPending] = useActionState(createBeat, undefined);
  useEffect(() => { if (state?.ok) setEditing(false); }, [state]);
  return (
    <div className="card overflow-hidden">
      <div className="flex items-start gap-3 p-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-tint text-[12px] font-bold text-brand">{office.code}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold">{office.name}</div>
          <div className="text-[12px] text-muted">{beats.length} beat{beats.length === 1 ? "" : "s"} · {officerCount} based here · next ref {office.refPrefix}{office.nextRef}</div>
        </div>
        <button onClick={() => setEditing(!editing)} className="text-[13px] font-semibold text-brand">{editing ? "Close" : "Letterhead"}</button>
      </div>
      {editing ? (
        <form action={action} className="flex flex-col gap-3 border-t border-line bg-[#FAFBF9] p-4">
          <input type="hidden" name="officeId" value={office.id} />
          <OfficeFields office={office} />
          {state?.error ? <p className="text-sm text-red-700">{state.error}</p> : null}
          <button className="btn btn-primary" disabled={pending}>{pending ? "Saving…" : "Save region"}</button>
        </form>
      ) : null}
      <div className="border-t border-line">
        {beats.map((b) => <BeatRow key={b.id} beat={b} />)}
        <form action={beatAction} className="flex items-center gap-2 px-4 py-2.5">
          <input type="hidden" name="officeId" value={office.id} />
          <input className="input h-9 text-[14px]" name="name" placeholder="New beat, e.g. Beat E" />
          <button className="btn btn-ghost min-h-9 shrink-0 whitespace-nowrap px-3 text-[13px]" disabled={beatPending}>Add beat</button>
        </form>
        {beatState?.error ? <p className="px-4 pb-2 text-[12px] text-red-700">{beatState.error}</p> : null}
      </div>
    </div>
  );
}

function BeatRow({ beat }: { beat: { id: number; name: string; members: { id: number; name: string; color: string }[] } }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(beat.name);
  const [pending, start] = useTransition();
  return (
    <div className="flex items-center gap-3 border-b border-[#F1F3F0] px-4 py-2.5">
      {editing ? (
        <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); start(async () => { await renameBeat(beat.id, name); setEditing(false); }); }}>
          <input className="input h-9 text-[14px]" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <button className="btn btn-primary min-h-9 px-3 text-[13px]" disabled={pending}>Save</button>
        </form>
      ) : (
        <>
          <span className="flex-1 text-[14px] font-medium">{beat.name}</span>
          <span className="flex -space-x-1.5">
            {beat.members.slice(0, 5).map((m) => <span key={m.id} title={m.name} className="rounded-full ring-2 ring-white"><Avatar name={m.name} color={m.color} size={24} /></span>)}
          </span>
          <span className="w-16 text-right text-[12px] text-muted">{beat.members.length} officer{beat.members.length === 1 ? "" : "s"}</span>
          <button onClick={() => setEditing(true)} aria-label={`Rename ${beat.name}`} className="text-muted hover:text-ink"><Icon name="edit" size={16} /></button>
        </>
      )}
    </div>
  );
}

export function NewRegion() {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(createRegion, undefined);
  useEffect(() => { if (state?.ok) setOpen(false); }, [state]);
  if (!open) return <button onClick={() => setOpen(true)} className="btn btn-ghost border-dashed"><Icon name="plus" size={18} />Add a region</button>;
  return (
    <form action={action} className="card flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between"><span className="text-[15px] font-semibold">New region</span><button type="button" onClick={() => setOpen(false)} className="text-[13px] text-muted">Cancel</button></div>
      <OfficeFields />
      {state?.error ? <p className="text-sm text-red-700">{state.error}</p> : null}
      <button className="btn btn-primary" disabled={pending}>{pending ? "Adding…" : "Add region"}</button>
    </form>
  );
}

/* ---------------- officers ---------------- */

export function OfficerRow({ officer, beatIds, regions, beats, isMe }: {
  officer: { id: number; name: string; email: string; color: string; designation: string; phone: string; role: "admin" | "officer"; officeId: number | null };
  beatIds: number[]; regions: Region[]; beats: BeatLite[]; isMe: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ ...officer, beatIds });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const regionOf = (id: number | null) => regions.find((r) => r.id === id);
  const beatName = (id: number) => { const b = beats.find((x) => x.id === id); return b ? `${regionOf(b.officeId)?.code ?? ""} ${b.name}`.trim() : ""; };
  const toggleBeat = (id: number) => setF({ ...f, beatIds: f.beatIds.includes(id) ? f.beatIds.filter((x) => x !== id) : [...f.beatIds, id] });
  const save = () => start(async () => {
    const r = await updateOfficer({ userId: officer.id, name: f.name, designation: f.designation, phone: f.phone, officeId: f.officeId, role: f.role, beatIds: f.beatIds });
    setMsg(r?.error ? { ok: false, text: r.error } : { ok: true, text: "Saved." });
    if (!r?.error) setOpen(false);
  });
  return (
    <div className="border-b border-line last:border-0">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#FAFBF9]">
        <Avatar name={officer.name} color={officer.color} size={34} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold">{officer.name}{isMe ? <span className="ml-1.5 text-[11px] font-medium text-muted">(you)</span> : null}{officer.role === "admin" ? <span className="ml-1.5 rounded bg-brand-tint px-1.5 py-px text-[10px] font-bold text-brand">ADMIN</span> : null}</span>
          <span className="block truncate text-[12px] text-muted">{officer.designation} · {regionOf(officer.officeId)?.name ?? "No home region"}</span>
          <span className="mt-1 flex flex-wrap gap-1">
            {beatIds.length ? beatIds.map((id) => <span key={id} className="rounded-md bg-paper px-1.5 py-0.5 text-[11px] font-semibold text-soft">{beatName(id)}</span>) : <span className="text-[11px] text-amber-800">No beats: sees no businesses</span>}
          </span>
        </span>
        <Icon name="chevron" size={16} className={`text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {msg && !open ? <p className={`px-4 pb-2 text-[12px] ${msg.ok ? "text-brand" : "text-red-700"}`}>{msg.text}</p> : null}
      {open ? (
        <div className="flex flex-col gap-3 border-t border-line bg-[#FAFBF9] p-4">
          <div className="text-[12px] text-muted">{officer.email}</div>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1"><span className="label">Name</span><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label className="flex flex-col gap-1"><span className="label">Designation</span><input className="input" value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })} placeholder="Beat Officer" /></label>
            <label className="flex flex-col gap-1"><span className="label">Mobile</span><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="03xx-xxxxxxx" /></label>
            <label className="flex flex-col gap-1"><span className="label">Access</span>
              <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as "admin" | "officer" })} disabled={isMe}>
                <option value="officer">Officer: own beats only</option>
                <option value="admin">Admin: all regions</option>
              </select>
            </label>
          </div>
          <label className="flex flex-col gap-1"><span className="label">Home region</span>
            <select className="input" value={f.officeId ?? ""} onChange={(e) => setF({ ...f, officeId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">None</option>
              {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <div className="flex flex-col gap-2">
            <span className="label">Beats they work · tap to add or remove</span>
            {regions.map((r) => {
              const rb = beats.filter((b) => b.officeId === r.id);
              if (!rb.length) return null;
              return (
                <div key={r.id} className="flex flex-wrap items-center gap-1.5">
                  <span className="w-14 text-[11px] font-bold text-muted">{r.code}</span>
                  {rb.map((b) => <button key={b.id} onClick={() => toggleBeat(b.id)} className={`chip min-h-8 text-[12px] ${f.beatIds.includes(b.id) ? "chip-on" : ""}`}>{b.name}</button>)}
                </div>
              );
            })}
            {f.role === "admin" ? <p className="text-[11px] text-muted">Admins can see every region; beats here only decide whose team view they appear in.</p> : null}
          </div>
          {!isMe ? <ResetLink userId={officer.id} name={officer.name} /> : null}
          {msg && !msg.ok ? <p className="text-sm text-red-700">{msg.text}</p> : null}
          <div className="flex gap-2">
            <button className="btn btn-ghost" onClick={() => { setF({ ...officer, beatIds }); setOpen(false); }}>Cancel</button>
            <button className="btn btn-primary flex-1" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save officer"}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** For an officer who forgot their password: a one-time link to choose a new one, to send them. */
function ResetLink({ userId, name }: { userId: number; name: string }) {
  const [link, setLink] = useState<{ url: string; phone: string } | null>(null);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const make = () => start(async () => {
    const r = await createResetLink(userId);
    if ("error" in r && r.error) { setErr(r.error); return; }
    if ("token" in r && r.token) setLink({ url: `${window.location.origin}/invite/${r.token}`, phone: r.phone });
  });
  const wa = link ? (() => {
    const d = link.phone.replace(/\D/g, "");
    const num = d.startsWith("92") ? d : d.startsWith("0") ? "92" + d.slice(1) : d;
    const text = `Assalam-o-Alaikum ${name.split(" ")[0]}, here is your link to set a new Beat App password (works once, for 2 days): ${link.url}`;
    return `https://wa.me/${num.length >= 11 ? num : ""}?text=${encodeURIComponent(text)}`;
  })() : "";
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-white p-3">
      <span className="flex items-center gap-1.5 text-[13px] font-semibold"><Icon name="lock" size={15} className="text-brand" />Forgot their password?</span>
      {link ? (
        <>
          <code className="break-all rounded-lg bg-paper px-2.5 py-2 text-[12px]">{link.url}</code>
          <div className="flex gap-2">
            <button onClick={() => { void navigator.clipboard.writeText(link.url); setCopied(true); }} className="btn btn-ghost min-h-10 flex-1 text-[13px]">{copied ? "Copied" : "Copy link"}</button>
            <a href={wa} target="_blank" rel="noreferrer" className="btn min-h-10 flex-1 gap-1.5 bg-[#25D366] text-[13px] text-[#073B1F]"><Icon name="whatsapp" size={15} />Send on WhatsApp</a>
          </div>
          <span className="text-[11px] text-muted">Works once, for 2 days. Their old password works until they use it.</span>
        </>
      ) : (
        <>
          <span className="text-[12px] text-muted">Make a one-time link for {name.split(" ")[0]} to choose a new password.</span>
          <button onClick={make} disabled={pending} className="btn btn-ghost min-h-10 self-start text-[13px]">{pending ? "Making…" : "Make a password reset link"}</button>
          {err ? <span className="text-[12px] text-red-700">{err}</span> : null}
        </>
      )}
    </div>
  );
}

/* ---------------- invites ---------------- */

export function InviteForm({ regions, beats }: { regions: Region[]; beats: BeatLite[] }) {
  const [state, action, pending] = useActionState(createInvite, undefined);
  const [copied, setCopied] = useState(false);
  const [regionId, setRegionId] = useState(regions[0]?.id ?? 0);
  const link = state?.ok && typeof window !== "undefined" ? `${window.location.origin}/invite/${state.ok}` : "";
  const rb = beats.filter((b) => b.officeId === regionId);
  return (
    <form action={action} className="card flex flex-col gap-3 p-3.5">
      <div className="grid grid-cols-2 gap-2">
        <input className="input" name="name" placeholder="Full name" required />
        <input className="input" name="email" type="email" placeholder="Email" required />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <select className="input" value={regionId} onChange={(e) => setRegionId(Number(e.target.value))} aria-label="Region">
          {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <select className="input" name="beatId" key={regionId} aria-label="Beat">
          {rb.length ? rb.map((b) => <option key={b.id} value={b.id}>{b.name}</option>) : <option value="">No beats in this region yet</option>}
        </select>
      </div>
      <select className="input" name="role" aria-label="Access"><option value="officer">Officer: own beats only</option><option value="admin">Admin: all regions</option></select>
      {state?.error ? <p className="text-sm text-red-700">{state.error}</p> : null}
      {link ? (
        <div className="flex flex-col gap-2 rounded-xl bg-brand-wash p-3">
          <span className="text-[12px] font-semibold text-brand">Invite link (works once, 7 days)</span>
          <code className="break-all text-[12px]">{link}</code>
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost min-h-9 flex-1 text-[13px]" onClick={() => { navigator.clipboard.writeText(link); setCopied(true); }}>{copied ? "Copied" : "Copy link"}</button>
            <a className="btn btn-primary min-h-9 flex-1 text-[13px]" href={`https://wa.me/?text=${encodeURIComponent(`Join our beat on Beat App: ${link}`)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
          </div>
        </div>
      ) : null}
      <button className="btn btn-primary" disabled={pending}>{pending ? "Creating…" : "Create invite link"}</button>
    </form>
  );
}
