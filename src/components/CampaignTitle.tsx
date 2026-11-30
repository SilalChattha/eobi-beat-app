"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { renameCampaign } from "@/app/actions";
import { Icon } from "./Icon";

/** List name with an inline rename (pencil → field → Save / Esc). */
export function CampaignTitle({ id, name }: { id: number; name: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [current, setCurrent] = useState(name);
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    if (value.trim() === current) { setEditing(false); return; }
    const r = await renameCampaign(id, value);
    if (r?.error) { setErr(r.error); return; }
    setCurrent(value.trim()); setErr(""); setEditing(false); router.refresh();
  });
  if (!editing) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <h1 className="font-display truncate text-2xl font-semibold lg:text-[28px]">{current}</h1>
        <button onClick={() => { setValue(current); setEditing(true); }} aria-label="Rename list" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-white hover:text-ink"><Icon name="edit" size={17} /></button>
      </div>
    );
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center gap-2">
        <label className="sr-only" htmlFor={`rename-${id}`}>List name</label>
        <input id={`rename-${id}`} autoFocus value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
          maxLength={80} className="input h-11 min-w-0 flex-1 font-display text-[20px] font-semibold" />
        <button className="btn btn-primary min-h-11 px-4 text-[14px]" disabled={pending}>{pending ? "…" : "Save"}</button>
        <button type="button" onClick={() => { setEditing(false); setErr(""); }} className="btn btn-ghost min-h-11 px-3 text-[14px]">Cancel</button>
      </div>
      {err ? <p className="text-[12px] font-medium text-red-700">{err}</p> : null}
    </form>
  );
}
