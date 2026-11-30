"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { Avatar, BackButton, StatusPill } from "./ui";
import { Live } from "./Live";
import { QuickLog } from "./QuickLog";
import { SendWhatsApp } from "./SendWhatsApp";
import { NoticeEditor } from "./NoticeEditor";
import { markSeenAction, updateLeadAction, logActivityAction, flagLeadsAction } from "@/app/actions";
import { ACTIVITY_KINDS, LETTERS, STATUSES, fieldLabel, statusOf, letterOf } from "@/lib/constants";
import { chain, nextLetter } from "@/lib/letters";
import { addDays, daysBetween, dmy, timeAgo } from "@/lib/dates";
import { newClientId, queueLog } from "@/lib/outbox";
import type { FieldDef } from "@/db/schema";

type Lead = {
  id: number; name: string; address: string; location: string; area: string; category: string; contactPerson: string; phones: string;
  insuredPersons: number | null; eobiNo: string; status: string; nextFollowUp: string | null; followUpNote: string; extra: Record<string, string>;
  starred: boolean; resolvedAt: string | null; resolvedBy: string | null;
};
type Act = { id: number; kind: string; outcome: string; note: string; categories: string[]; userId: number | null; userName: string; userColor: string; at: string };
type Chg = { id: number; field: string; oldValue: string | null; newValue: string | null; userId: number | null; userName: string; userColor: string; at: string };
type N = { id: number; type: string; refNo: string; issueDate: string; voided: boolean; batchId: number | null };

const ACTION = "flex min-h-[58px] min-w-0 flex-col items-center justify-center gap-1 rounded-[14px] px-0.5 py-2 text-center text-[11px] font-semibold leading-tight tracking-tight";
const firstPhone = (p: string) => p.split(/[,/;]/)[0].replace(/[^\d+]/g, "");
const waNumber = (p: string) => { const d = firstPhone(p).replace(/\D/g, ""); return d.startsWith("0") ? "92" + d.slice(1) : d; };
const kindLabel = (k: string) => ACTIVITY_KINDS.find((x) => x.key === k)?.label ?? ({ notice: "Letter", note: "Note", import: "Imported", resolved: "Resolved", reopened: "Reopened" } as Record<string, string>)[k] ?? k;
const display = (field: string, v: string | null) => {
  if (!v) return "—";
  if (field === "status") return statusOf(v).label;
  if (field === "nextFollowUp") return dmy(v);
  return v;
};

export function LeadView({ me, today, lead, fieldDefs, campaignName, notices, activities, changes, seenAt, members, office, signoff, waTemplate }: {
  me: { id: number; name: string; color: string }; today: string; lead: Lead; fieldDefs: FieldDef[]; campaignName: string;
  notices: N[]; activities: Act[]; changes: Chg[]; seenAt: string; members: { id: number; name: string; color: string }[];
  office: { name: string; refPrefix: string }; signoff: { name: string; cell: string }; waTemplate: string | null;
}) {
  const [sending, setSending] = useState<number | null>(null);
  const [letterEdit, setLetterEdit] = useState<string | null>(null);
  const issued = notices.filter((x) => !x.voided);
  const router = useRouter();
  const [logOpen, setLogOpen] = useState<null | { kind: string }>(null);
  const [editing, setEditing] = useState(false);
  const [historyBy, setHistoryBy] = useState<number | "all">("all");
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const [resolving, setResolving] = useState(false);
  const [resolveNote, setResolveNote] = useState("");
  const flag = (op: "star" | "unstar" | "resolve" | "reopen", n = "") => start(async () => { await flagLeadsAction([lead.id], op, n); setResolving(false); setResolveNote(""); router.refresh(); });

  // After a call placed from the app, ask how it went as soon as the person comes back.
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) return;
      const raw = sessionStorage.getItem("pendingCall");
      if (!raw) return;
      const p = JSON.parse(raw) as { leadId: number; at: number };
      sessionStorage.removeItem("pendingCall");
      if (p.leadId === lead.id && Date.now() - p.at < 2 * 3600_000) setLogOpen({ kind: "call_out" });
    };
    document.addEventListener("visibilitychange", onVis);
    onVis();
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [lead.id]);

  const seen = Date.parse(seenAt);
  const unseenChanges = changes.filter((c) => c.userId !== me.id && Date.parse(c.at) > seen);
  const unseenActs = activities.filter((a) => a.userId !== me.id && Date.parse(a.at) > seen);
  const unseenBy = [...new Set([...unseenChanges, ...unseenActs].map((x) => x.userName.split(" ")[0]))];
  const latestUnseen = useMemo(() => {
    const m = new Map<string, Chg>();
    // changes are newest-first; keep the oldest "old" and newest "new" per field
    [...unseenChanges].reverse().forEach((c) => {
      const prev = m.get(c.field);
      m.set(c.field, prev ? { ...c, oldValue: prev.oldValue } : c);
    });
    return m;
  }, [unseenChanges]);

  const ch = chain(notices);
  const nx = nextLetter(notices, lead.status);
  // sent notices, newest first
  const sentList = LETTERS.filter((L) => ch[L.key]).map((L) => {
    const c = ch[L.key]!;
    return { L, n: issued.find((x) => x.type === L.key && x.refNo === c.refNo && x.issueDate === c.issueDate) ?? issued.find((x) => x.type === L.key)! };
  }).filter((x) => x.n).reverse();
  // the next notice is due when the reply time of the latest one runs out
  const latest = sentList[0];
  const dueIn = nx.type && latest ? daysBetween(today, addDays(latest.n.issueDate, latest.L.replyDays)) : null;

  // Notes (comments) are kept apart from the activity log and the audit trail of field changes.
  const [tab, setTab] = useState<"notes" | "activity" | "changes">("notes");
  type HItem = { t: "a"; at: string; userId: number | null; userName: string; userColor: string; a: Act } | { t: "c"; at: string; userId: number | null; userName: string; userColor: string; c: Chg };
  const byTab = useMemo(() => {
    const a: HItem[] = activities.map((x) => ({ t: "a" as const, at: x.at, userId: x.userId, userName: x.userName, userColor: x.userColor, a: x }));
    const c: HItem[] = changes.map((x) => ({ t: "c" as const, at: x.at, userId: x.userId, userName: x.userName, userColor: x.userColor, c: x }));
    return {
      notes: a.filter((x) => x.t === "a" && x.a.kind === "note"),
      activity: a.filter((x) => x.t === "a" && x.a.kind !== "note"),
      changes: c,
    };
  }, [activities, changes]);
  const unseenIn = (list: HItem[]) => list.filter((x) => x.userId !== me.id && Date.parse(x.at) > Date.parse(seenAt)).length;
  const history = useMemo(() => {
    const items = [...byTab[tab]].sort((x, y) => y.at.localeCompare(x.at));
    return historyBy === "all" ? items : items.filter((i) => i.userId === historyBy);
  }, [byTab, tab, historyBy]);

  const call = () => sessionStorage.setItem("pendingCall", JSON.stringify({ leadId: lead.id, at: Date.now() }));

  const sendNote = () => {
    if (!note.trim()) return;
    const input = { leadId: lead.id, kind: "note", note: note.trim(), clientId: newClientId(), at: new Date().toISOString() };
    setNote("");
    setTab("notes");
    start(async () => {
      if (!navigator.onLine) { await queueLog(input); return; }
      await logActivityAction(input);
      router.refresh();
    });
  };

  const fields: { key: string; label: string; value: string; type?: string }[] = [
    { key: "status", label: "Status", value: lead.status },
    { key: "contactPerson", label: "Contact person", value: lead.contactPerson },
    { key: "phones", label: "Phone", value: lead.phones, type: "tel" },
    { key: "insuredPersons", label: "IPs (insured persons)", value: lead.insuredPersons?.toString() ?? "", type: "number" },
    { key: "eobiNo", label: "EOBI reg. no.", value: lead.eobiNo },
    { key: "nextFollowUp", label: "Next follow-up", value: lead.nextFollowUp ?? "", type: "date" },
    { key: "location", label: "Building / market", value: lead.location },
    { key: "area", label: "Area", value: lead.area },
    { key: "address", label: "Address", value: lead.address },
    { key: "name", label: "Business name", value: lead.name },
    ...fieldDefs.map((f) => ({ key: `extra.${f.key}`, label: f.label, value: lead.extra[f.key] ?? "", type: f.type })),
  ];

  const composer = (mode: "fixed" | "inline") => (
    <div className="flex items-center gap-2">
      <label className={`flex h-[46px] flex-1 items-center rounded-[14px] border border-edge px-3.5 ${mode === "inline" ? "bg-white" : ""}`}>
        <span className="sr-only">Add a note</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && sendNote()} placeholder={`Add a note or @mention ${members.find((m) => m.id !== me.id)?.name.split(" ")[0] ?? "a colleague"}…`} className="flex-1 bg-transparent text-[14px] outline-none" />
      </label>
      <button onClick={sendNote} aria-label="Send note" className="flex h-[46px] w-[46px] items-center justify-center rounded-[14px] bg-brand text-white"><Icon name="send" size={18} /></button>
    </div>
  );

  return (
    <div className="pb-28 lg:pb-6">
      <div className="flex flex-col gap-3 px-5 pt-4 lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start lg:gap-6 lg:px-0 xl:grid-cols-[minmax(0,1fr)_460px]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <BackButton href="/leads" />
          <PresenceSlot leadId={lead.id} />
          <StatusPill status={lead.status} />
        </div>
        <div>
          <div className="flex items-start gap-2">
            <h1 className="font-display min-w-0 flex-1 text-[26px] font-semibold leading-tight lg:text-[30px]">{lead.name}</h1>
            <button onClick={() => flag(lead.starred ? "unstar" : "star")} disabled={pending} aria-pressed={lead.starred} aria-label={lead.starred ? "Remove star" : "Star this employer"} title={lead.starred ? "Starred: tap to remove" : "Star this employer"}
              className={`flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-[13px] font-semibold sm:px-3 ${lead.starred ? "border-[#FCD34D] bg-[#FEF3C7] text-[#92400E]" : "border-edge bg-white text-soft"}`}>
              <Icon name="star" size={18} strokeWidth={2.2} className={lead.starred ? "fill-[#F59E0B] text-[#D97706]" : ""} /><span className="hidden sm:inline">{lead.starred ? "Starred" : "Star"}</span>
            </button>
          </div>
          <p className="mt-1 break-words text-[13px] leading-snug text-muted">{lead.address || [lead.location, lead.area].filter(Boolean).join(", ")}</p>
          {campaignName ? <p className="mt-0.5 text-[12px] text-muted">{campaignName}</p> : null}
        </div>
        <div className="grid grid-cols-4 gap-2 lg:max-w-lg">
          {lead.phones ? (
            <a href={`tel:${firstPhone(lead.phones)}`} onClick={call} className={`${ACTION} bg-brand text-white`}><Icon name="phone" size={18} /><span className="max-w-full truncate">Call</span></a>
          ) : (
            <button onClick={() => setEditing(true)} className={`${ACTION} border border-dashed border-edge bg-white text-muted`}><Icon name="phone" size={18} /><span className="max-w-full truncate">Add phone</span></button>
          )}
          <a href={lead.phones ? `https://wa.me/${waNumber(lead.phones)}` : undefined} target="_blank" rel="noreferrer" aria-disabled={!lead.phones} className={`${ACTION} border border-edge bg-white ${lead.phones ? "text-ink" : "pointer-events-none text-muted opacity-60"}`}><Icon name="whatsapp" size={18} className="text-brand" /><span className="max-w-full truncate">WhatsApp</span></a>
          <button onClick={() => setLogOpen({ kind: "visit" })} className={`${ACTION} border border-edge bg-white`}><Icon name="edit" size={18} className="text-brand" /><span className="max-w-full truncate">Log</span></button>
          <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lead.name} ${lead.address || lead.location} Lahore`)}`} target="_blank" rel="noreferrer" className={`${ACTION} border border-edge bg-white`}><Icon name="pin" size={18} className="text-brand" /><span className="max-w-full truncate">Map</span></a>
        </div>

        {/* notices: what's been sent (each with its own WhatsApp button), then the next one to issue */}
        <div className="card flex flex-col gap-3 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[15px] font-semibold">Notices</span>
            {/* progress through the four notices; tap one to record or correct it */}
            <div className="flex items-center gap-1">
              {LETTERS.map((L, i) => {
                const n = ch[L.key];
                return (
                  <span key={L.key} className="flex items-center gap-1">
                    {i ? <span className={`h-px w-2.5 ${n ? "bg-[#9BB8A6]" : "bg-[#DDE2DC]"}`} /> : null}
                    <button onClick={() => setLetterEdit(L.key)} aria-label={n ? `Edit ${L.label}` : `Record ${L.label} sent on paper`} title={L.label}
                      className={`flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-[11px] font-bold ${n ? "text-white" : "border border-[#D3D8D2] bg-white text-muted"}`}
                      style={n ? { background: L.color } : undefined}>{L.key === "showcause" ? "SC" : i + 1}</button>
                  </span>
                );
              })}
            </div>
          </div>

          {sentList.length ? (
            <div className="flex flex-col gap-2">
              <span className="label">Sent</span>
              {sentList.map(({ L, n }, i) => (
                <div key={n.id} className={`flex flex-col gap-2 rounded-xl border p-3 ${i === 0 ? "border-edge bg-white" : "border-line bg-paper"}`}>
                  <div className="flex items-start gap-2.5">
                    <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: L.color }} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold">{L.label}</span>
                      <span className="block text-[12px] text-muted">Ref {n.refNo} · {dmy(n.issueDate)}{n.batchId ? "" : " · recorded"}</span>
                    </span>
                    <button onClick={() => setLetterEdit(L.key)} aria-label={`Edit ${L.label}`} className="btn btn-ghost min-h-9 w-9 shrink-0 p-0"><Icon name="edit" size={15} /></button>
                  </div>
                  <div className="flex gap-2">
                    <a href={`/api/notices/letter/${n.id}`} target="_blank" rel="noreferrer" className="btn btn-ghost min-h-10 flex-1 gap-1.5 px-3 text-[13px]"><Icon name="doc" size={16} />View PDF</a>
                    <button onClick={() => setSending(n.id)} className="btn min-h-10 flex-[1.4] gap-1.5 border border-[#25D366]/40 bg-[#E9FBEF] px-3 text-[13px] text-[#0B6B34]"><Icon name="whatsapp" size={16} />Send on WhatsApp</button>
                  </div>
                </div>
              ))}
            </div>
          ) : <p className="text-[13px] text-muted">No notices sent yet.</p>}

          {nx.type && !lead.resolvedAt ? (
            <div className="flex flex-col gap-2.5 rounded-xl border border-dashed border-[#9BB8A6] bg-brand-wash p-3">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0">
                  <span className="label">Next to issue</span>
                  <span className="block text-[15px] font-semibold">{letterOf(nx.type).label}</span>
                </span>
                {dueIn !== null ? <span className={`shrink-0 rounded-md px-2 py-0.5 text-[12px] font-semibold ${dueIn <= 0 ? "bg-[#FFF1D6] text-[#7A4300]" : "bg-white text-soft"}`}>{dueIn <= 0 ? "Due now" : `Due in ${dueIn} day${dueIn === 1 ? "" : "s"}`}</span> : null}
              </div>
              <p className="text-[12px] leading-snug text-soft">Not issued yet. Issuing gives it the next ref no. and today's date{issued.length ? ", cites the earlier notices," : ""} and then you can send it on WhatsApp.</p>
              <div className="flex gap-2">
                <a href={`/api/notices/preview?leadId=${lead.id}&type=${nx.type}`} target="_blank" className="btn btn-ghost min-h-11 flex-1 px-3 text-[14px]">Preview</a>
                <Link href={`/notices/new?ids=${lead.id}`} className="btn btn-primary min-h-11 flex-[1.4] px-3 text-[14px]">Issue {letterOf(nx.type).label}</Link>
              </div>
              <button onClick={() => setLetterEdit(nx.type!)} className="self-start text-[12px] font-semibold text-muted underline">Already sent it on paper? Record it</button>
            </div>
          ) : nx.reason && !lead.resolvedAt ? <p className="rounded-xl bg-paper px-3 py-2 text-[13px] text-soft">{nx.reason}</p> : null}
        </div>

        {lead.resolvedAt ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] border border-line bg-[#F1F3F0] p-3">
            <Icon name="resolve" size={20} className="shrink-0 text-brand" />
            <span className="min-w-[60%] flex-1 text-[13px]"><b className="font-semibold">Resolved</b>{lead.resolvedBy ? ` by ${lead.resolvedBy.split(" ")[0]}` : ""} · {dmy(lead.resolvedAt.slice(0, 10))}<span className="block text-[12px] text-muted">Hidden from Today, counts and letters due.</span></span>
            <button onClick={() => flag("reopen")} disabled={pending} className="btn btn-ghost min-h-10 shrink-0 px-3 text-[13px]">Reopen</button>
          </div>
        ) : resolving ? (
          <div className="card flex flex-col gap-2.5 p-3.5">
            <span className="text-[14px] font-semibold">Mark as resolved</span>
            <span className="text-[12px] text-muted">It leaves Today, the list counts and letters due. You can still find it under the Resolved filter and reopen it.</span>
            <textarea className="input" rows={2} value={resolveNote} onChange={(e) => setResolveNote(e.target.value)} placeholder="Why? e.g. registered as BIB05274, closed down, below 5 employees (optional)" />
            <div className="flex gap-2">
              <button className="btn btn-ghost" onClick={() => setResolving(false)}>Cancel</button>
              <button className="btn btn-primary flex-1" disabled={pending} onClick={() => flag("resolve", resolveNote)}>{pending ? "Saving…" : "Mark resolved"}</button>
            </div>
          </div>
        ) : (
          <button onClick={() => setResolving(true)} className="flex min-h-11 items-center justify-center gap-2 self-start rounded-xl px-1 text-[13px] font-semibold text-muted hover:text-ink"><Icon name="resolve" size={17} />Mark as resolved</button>
        )}

        {/* what changed since I last looked */}
        {unseenChanges.length + unseenActs.length > 0 ? (
          <div className="flex items-center gap-3 rounded-[14px] border border-[#A7D8D2] bg-[#E3F3F1] p-3">
            <span className="flex-1">
              <span className="block text-[13px] font-semibold text-[#0B4F4A]">{unseenBy.join(" & ")} changed {unseenChanges.length ? `${latestUnseen.size} field${latestUnseen.size === 1 ? "" : "s"}` : ""}{unseenChanges.length && unseenActs.length ? " and " : ""}{unseenActs.length ? `logged ${unseenActs.length} update${unseenActs.length === 1 ? "" : "s"}` : ""}</span>
              <span className="block text-[12px] text-[#255E58]">Since you last opened · highlighted below</span>
            </span>
            <button disabled={pending} onClick={() => start(async () => { await markSeenAction(lead.id); router.refresh(); })} className="h-9 rounded-[10px] bg-[#0F766E] px-3 text-[12px] font-semibold text-white">Mark as seen</button>
          </div>
        ) : null}

        {/* details */}
        <div className="flex items-center justify-between pt-1">
          <h2 className="font-display text-[16px] font-semibold">Details</h2>
          <button onClick={() => setEditing(!editing)} className="text-[13px] font-semibold text-brand">{editing ? "Cancel" : "Edit"}</button>
        </div>
        {editing ? (
          <EditForm fields={fields} onDone={() => { setEditing(false); router.refresh(); }} leadId={lead.id} />
        ) : (
          <div className="card overflow-hidden lg:grid lg:grid-cols-2">
            {fields.filter((f) => f.value || latestUnseen.has(f.key) || ["status", "contactPerson", "phones", "insuredPersons"].includes(f.key)).map((f) => {
              const u = latestUnseen.get(f.key);
              return (
                <div key={f.key} className="flex gap-2.5 border-b border-[#F1F3F0] py-2.5 pr-3 last:border-0" style={{ background: u ? "#F3FAF9" : undefined }}>
                  <span className="w-[3px] rounded-r" style={{ background: u ? u.userColor : "transparent" }} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="label">{f.label}</span>
                      {u ? <span className="text-[11px] font-semibold" style={{ color: u.userColor }}>{u.userName.split(" ")[0]} · {timeAgo(u.at)}</span> : null}
                    </span>
                    {u ? <span className="block text-[12px] text-[#8A938C] line-through">{display(f.key, u.oldValue)}</span> : null}
                    <span className="block break-words text-[14px] font-medium">{f.key === "status" ? statusOf(f.value).label : f.type === "date" ? (f.value ? dmy(f.value) : "—") : f.value || "—"}</span>
                  </span>
                </div>
              );
            })}
          </div>
        )}

      </div>

      {/* history */}
      <div className="flex flex-col gap-3 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto lg:pr-1">
        {tab === "notes" ? <div className="hidden lg:block">{composer("inline")}</div> : null}
        <div role="tablist" aria-label="Notes and history" className="mt-2 grid grid-cols-3 gap-1 rounded-xl bg-[#E9ECE8] p-1 lg:mt-0">
          {([["notes", "Notes"], ["activity", "Activity"], ["changes", "Changes"]] as const).map(([k, l]) => {
            const fresh = unseenIn(byTab[k]);
            return (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={`flex min-h-10 flex-wrap items-center justify-center gap-x-1.5 rounded-lg px-1 text-[13px] font-semibold ${tab === k ? "bg-white text-ink shadow-sm" : "text-soft"}`}>
                {l}<span className={`rounded-full px-1.5 text-[11px] ${fresh ? "bg-[#0F766E] text-white" : "text-muted"}`}>{fresh ? `${fresh} new` : byTab[k].length}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12px] text-muted">{tab === "notes" ? "Comments from the team" : tab === "activity" ? "Calls, visits, letters and sends" : "Every field change: who, when, from what"}</span>
          <div className="flex gap-1.5">
            <button onClick={() => setHistoryBy("all")} className={`rounded-full px-2.5 py-1 text-[12px] font-semibold ${historyBy === "all" ? "bg-ink text-white" : "bg-white text-soft"}`}>All</button>
            {members.map((m) => (
              <button key={m.id} onClick={() => setHistoryBy(m.id)} className="rounded-full px-2.5 py-1 text-[12px] font-semibold" style={historyBy === m.id ? { background: m.color, color: "#fff" } : { background: m.color + "1A", color: m.color }}>
                {m.id === me.id ? "Me" : m.name.split(" ")[0]}
              </button>
            ))}
          </div>
        </div>
        <ol className="flex flex-col gap-3">
          {history.map((h) => {
            const isNew = h.userId !== me.id && Date.parse(h.at) > seen;
            return (
              <li key={h.t + (h.t === "a" ? h.a.id : h.c.id)} className="flex gap-2.5">
                <Avatar name={h.userName} color={h.userColor} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px]">
                    <b className="font-semibold">{h.userId === me.id ? "You" : h.userName.split(" ")[0]}</b>
                    {h.t === "a" ? <> · {kindLabel(h.a.kind)}{h.a.outcome && !h.a.categories.length ? ` · ${h.a.outcome}` : ""}</> : <> changed <b className="font-semibold">{fieldLabel(h.c.field.replace(/^extra\./, ""))}</b></>}
                    <span className="text-muted"> · {timeAgo(h.at)}</span>
                    {isNew ? <span className="ml-1.5 rounded bg-[#0F766E] px-1.5 py-px text-[10px] font-bold text-white">NEW</span> : null}
                  </div>
                  {h.t === "a" && h.a.categories.length ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {h.a.categories.map((c) => <span key={c} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${c === "Plan B" ? "bg-[#EDE9FE] text-[#5B21B6]" : "bg-brand-tint text-brand"}`}>{c}</span>)}
                    </div>
                  ) : null}
                  {h.t === "a" && h.a.note ? <p className="mt-1 whitespace-pre-wrap rounded-[10px] border border-line bg-white px-2.5 py-2 text-[13px] text-soft">{highlightMentions(h.a.note)}</p> : null}
                  {h.t === "c" ? <p className="text-[12px] text-muted"><span className="line-through">{display(h.c.field, h.c.oldValue)}</span> → <span className="font-semibold text-ink">{display(h.c.field, h.c.newValue)}</span></p> : null}
                </div>
              </li>
            );
          })}
          {history.length === 0 ? <li className="text-[13px] text-muted">{tab === "notes" ? "No notes yet. Add one below." : tab === "activity" ? "No calls, visits or letters yet." : "No changes yet."}</li> : null}
        </ol>
      </div>
      </div>

      {/* note composer: fixed at the bottom on phones, inline above history on desktop */}
      <div className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white px-4 pt-2.5 lg:hidden">
        <div className="mx-auto max-w-xl">{composer("fixed")}</div>
      </div>

      {letterEdit ? (
        <NoticeEditor leadId={lead.id} type={letterEdit} notice={(() => { const n = issued.filter((x) => x.type === letterEdit).sort((a, b) => b.issueDate.localeCompare(a.issueDate))[0]; return n ? { id: n.id, type: n.type, refNo: n.refNo, issueDate: n.issueDate } : null; })()}
          today={today} refPrefix={office.refPrefix} onClose={(changed) => { setLetterEdit(null); if (changed) router.refresh(); }} />
      ) : null}
      {sending ? <SendWhatsApp lead={{ id: lead.id, name: lead.name, phones: lead.phones }} notices={issued.filter((x) => x.id === sending)} office={office} signoff={signoff} template={waTemplate} onClose={() => { setSending(null); router.refresh(); }} /> : null}
      {logOpen ? <QuickLog lead={{ id: lead.id, name: lead.name, status: lead.status, ips: lead.insuredPersons }} today={today} initialKind={logOpen.kind} onClose={() => { setLogOpen(null); router.refresh(); }} /> : null}
    </div>
  );
}

function highlightMentions(text: string) {
  return text.split(/(@\w+)/g).map((p, i) => (p.startsWith("@") ? <b key={i} className="font-semibold text-[#6D28D9]">{p}</b> : p));
}

function PresenceSlot({ leadId }: { leadId: number }) {
  return <span className="flex-1 flex justify-center"><Live leadId={leadId} showPresence /></span>;
}

function EditForm({ fields, leadId, onDone }: { fields: { key: string; label: string; value: string; type?: string }[]; leadId: number; onDone: () => void }) {
  const [vals, setVals] = useState(() => Object.fromEntries(fields.map((f) => [f.key, f.value])));
  const [pending, start] = useTransition();
  const [err, setErr] = useState("");
  const save = () => start(async () => {
    const patch: Record<string, unknown> = {};
    const extra: Record<string, string> = {};
    for (const f of fields) {
      if (vals[f.key] === f.value) continue;
      if (f.key.startsWith("extra.")) extra[f.key.slice(6)] = vals[f.key];
      else patch[f.key] = vals[f.key];
    }
    if (Object.keys(extra).length) patch.extra = extra;
    try { await updateLeadAction(leadId, patch); onDone(); } catch (e) { setErr((e as Error).message); }
  });
  return (
    <div className="card flex flex-col gap-3 p-3.5">
      {fields.map((f) => (
        <label key={f.key} className="flex flex-col gap-1">
          <span className="label">{f.label}</span>
          {f.key === "status" ? (
            <select className="input" value={vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}>
              {STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          ) : f.key === "address" ? (
            <textarea className="input" rows={2} value={vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} />
          ) : (
            <input className="input" type={f.type === "number" ? "number" : f.type === "date" ? "date" : f.type === "tel" ? "tel" : "text"} value={vals[f.key]} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} />
          )}
        </label>
      ))}
      {err ? <p className="text-sm text-red-700">{err}</p> : null}
      <button className="btn btn-primary" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save changes"}</button>
      <p className="text-[12px] text-muted">Every change is recorded with your name, so your team sees exactly what changed.</p>
    </div>
  );
}

