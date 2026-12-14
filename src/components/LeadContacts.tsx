"use client";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { savePatch } from "@/lib/local/actions";
import { cleanContacts, DESIGNATIONS, numbersIn, type Contact } from "@/lib/contacts";

const tel = (p: string) => (numbersIn(p)[0] ?? p).replace(/[^\d+]/g, "");
const wa = (p: string) => { const d = tel(p).replace(/\D/g, ""); return d.startsWith("0") ? "92" + d.slice(1) : d; };
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";

/**
 * The people at a business: who they are, their designation and number, with call and WhatsApp on each.
 * The first is the main contact (used for the Call / WhatsApp buttons, letters and lists). Saved through the
 * same queue as every other edit, so it works with no signal.
 */
export function LeadContacts({ leadId, contacts, onSaved }: { leadId: number; contacts: Contact[]; onSaved: () => void }) {
  const [list, setList] = useState(contacts);
  const [edit, setEdit] = useState<string | null>(null); // id being edited, or "new"
  const [draft, setDraft] = useState<Contact>({ id: "", name: "", designation: "", phone: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { if (!edit) setList(contacts); }, [contacts]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (next: Contact[], note = "") => {
    setBusy(true); setMsg("");
    const clean = cleanContacts(next);
    try {
      const r = await savePatch(leadId, { contacts: clean }, "People");
      if (r.error) { setMsg(r.error); return false; }
      setList(clean); setEdit(null);
      setMsg(r.queued ? "Saved on this phone; it goes up when there's a connection." : note);
      // refresh from the server only when it has it (with no signal there's nothing to fetch)
      if (!r.queued) onSaved();
      return true;
    } catch (e) { setMsg((e as Error).message || "Couldn't save."); return false; }
    finally { setBusy(false); }
  };
  const open = (c?: Contact) => { setEdit(c ? c.id : "new"); setDraft(c ?? { id: "", name: "", designation: "", phone: "" }); setMsg(""); };
  const submit = () => {
    if (!draft.name.trim() && !draft.phone.trim()) { setMsg("Add a name or a number."); return; }
    save(edit === "new" ? [...list, draft] : list.map((c) => (c.id === edit ? draft : c)));
  };
  const remove = (id: string) => save(list.filter((c) => c.id !== id), "Removed.");
  const makeMain = (id: string) => save([...list.filter((c) => c.id === id), ...list.filter((c) => c.id !== id)], "Main contact changed.");

  const form = (
    <div className="flex flex-col gap-2 bg-paper p-3">
      <label className="flex flex-col gap-0.5"><span className="label">Name</span>
        <input className="input" autoFocus value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Ali Raza" autoComplete="off" /></label>
      <label className="flex flex-col gap-0.5"><span className="label">Designation</span>
        <input className="input" list="designations" value={draft.designation} onChange={(e) => setDraft({ ...draft, designation: e.target.value })} placeholder="Owner, Manager, HR…" autoComplete="off" /></label>
      <div className="flex flex-wrap gap-1.5">
        {DESIGNATIONS.slice(0, 8).map((d) => (
          <button key={d} type="button" onClick={() => setDraft({ ...draft, designation: d })} className={`chip !min-h-8 !px-2.5 !text-[12px] ${draft.designation === d ? "chip-on" : ""}`}>{d}</button>
        ))}
      </div>
      <label className="flex flex-col gap-0.5"><span className="label">Number</span>
        <input className="input" type="tel" inputMode="tel" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} placeholder="03xx-xxxxxxx" autoComplete="off" /></label>
      <div className="flex items-center gap-2 pt-1">
        {edit !== "new" ? <button onClick={() => remove(edit!)} disabled={busy} className="text-[13px] font-semibold text-[#9A2A1C]">Remove</button> : null}
        <span className="flex-1" />
        <button onClick={() => { setEdit(null); setMsg(""); }} className="btn btn-ghost min-h-10 px-4">Cancel</button>
        <button onClick={submit} disabled={busy} className="btn btn-primary min-h-10 px-5">{busy ? "Saving…" : "Save"}</button>
      </div>
    </div>
  );

  return (
    <section className="flex flex-col gap-2" id="people">
      <datalist id="designations">{DESIGNATIONS.map((d) => <option key={d} value={d} />)}</datalist>
      <div className="flex items-baseline justify-between pt-1">
        <h2 className="font-display text-[16px] font-semibold">People{list.length ? <span className="ml-1.5 text-[13px] font-normal text-muted">{list.length}</span> : null}</h2>
        {edit !== "new" ? <button onClick={() => open()} className="flex items-center gap-1 text-[13px] font-semibold text-brand"><Icon name="plus" size={15} />Add person</button> : null}
      </div>
      <div className="card divide-y divide-line overflow-hidden">
        {!list.length && edit !== "new" ? (
          <button onClick={() => open()} className="w-full px-3.5 py-3 text-left text-[13px] text-muted">No one added yet. Add the owner, manager or HR person you deal with.</button>
        ) : null}
        {list.map((c, i) => (edit === c.id ? <div key={c.id}>{form}</div> : (
          <div key={c.id} className="flex items-center gap-2.5 px-3.5 py-2.5">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${i === 0 ? "bg-brand text-white" : "bg-paper text-soft"}`}>{initials(c.name)}</span>
            <button onClick={() => open(c)} className="min-w-0 flex-1 text-left" aria-label={`Edit ${c.name || "this person"}`}>
              <span className="flex flex-wrap items-center gap-x-1.5">
                <span className="truncate text-[14px] font-semibold">{c.name || "No name"}</span>
                {c.designation ? <span className="rounded-full bg-[#EEF2FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#3730A3]">{c.designation}</span> : null}
                {i === 0 && list.length > 1 ? <span className="text-[11px] font-semibold text-brand">Main contact</span> : null}
              </span>
              <span className="block truncate text-[12px] text-muted">{c.phone || "No number"}</span>
            </button>
            {i > 0 ? <button onClick={() => makeMain(c.id)} disabled={busy} className="hidden shrink-0 text-[12px] font-semibold text-muted underline sm:block">Make main</button> : null}
            {c.phone ? (
              <>
                <a href={`tel:${tel(c.phone)}`} aria-label={`Call ${c.name}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-edge text-brand"><Icon name="phone" size={16} /></a>
                <a href={`https://wa.me/${wa(c.phone)}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${c.name}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-edge text-brand"><Icon name="whatsapp" size={16} /></a>
              </>
            ) : null}
          </div>
        )))}
        {edit === "new" ? form : null}
      </div>
      {edit && edit !== "new" && list.findIndex((c) => c.id === edit) > 0 ? (
        <button onClick={() => makeMain(edit)} disabled={busy} className="self-start text-[12px] font-semibold text-brand">Make this the main contact</button>
      ) : null}
      {msg ? <p className="text-[12px] text-soft">{msg}</p> : null}
    </section>
  );
}
