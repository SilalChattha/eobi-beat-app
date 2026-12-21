"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { pdfView } from "@/lib/pdfLink";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { Avatar, BackButton, StatusPill } from "./ui";
import { Live } from "./Live";
import { QuickLog, short, type Nearby } from "./QuickLog";
import { RegistrationCard } from "./RegistrationCard";
import { SendWhatsApp } from "./SendWhatsApp";
import { ReprintOptions, reprintQuery, useReprintOptions, type ReprintDefaults } from "./ReprintOptions";
import { NoticeEditor } from "./NoticeEditor";
import { markSeenAction } from "@/app/actions";
import { saveFlags, saveLog, savePatch } from "@/lib/local/actions";
import { useAfterSave, useLocalMode } from "@/lib/local/mode";
import { getSync, liveHref } from "@/lib/local/status";
import { ACTIVITY_KINDS, LETTERS, STATUSES, fieldLabel, statusOf, letterOf } from "@/lib/constants";
import { chain, nextLetter } from "@/lib/letters";
import { addDays, daysBetween, dmy, niceDate, timeAgo } from "@/lib/dates";
import type { FieldDef } from "@/db/schema";
import { LeadPosition } from "./LeadPosition";
import { LeadContacts } from "./LeadContacts";
import { contactsOf, type Contact } from "@/lib/contacts";

type Lead = {
  id: number; name: string; address: string; location: string; area: string; category: string; contactPerson: string; phones: string; businessStarted: string | null;
  insuredPersons: number | null; eobiNo: string; status: string; nextFollowUp: string | null; followUpNote: string; extra: Record<string, string>;
  starred: boolean; resolvedAt: string | null; resolvedBy: string | null;
  lat?: number | null; lng?: number | null; geo?: string;
  contacts?: Contact[];
};
type Act = { id: number; kind: string; outcome: string; note: string; categories: string[]; userId: number | null; userName: string; userColor: string; at: string };
type Chg = { id: number; field: string; oldValue: string | null; newValue: string | null; userId: number | null; userName: string; userColor: string; at: string };
type N = { id: number; type: string; refNo: string; issueDate: string; voided: boolean; batchId: number | null; signed?: boolean; footer?: boolean };

const CONTACT_WORD: Record<string, string> = { call_out: "Called", call_in: "They called", visit: "Visited", visit_in: "They visited us", whatsapp: "WhatsApp", info: "Info received" };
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

export function LeadView({ me, today, lead, fieldDefs, campaignName, notices, activities, changes, seenAt, members, office, signoff, waTemplate, nearby, lastCheck, cbaOnline, reprint, cbaFlag }: {
  me: { id: number; name: string; color: string }; today: string; lead: Lead; fieldDefs: FieldDef[]; campaignName: string;
  notices: N[]; activities: Act[]; changes: Chg[]; seenAt: string; members: { id: number; name: string; color: string }[];
  office: { name: string; refPrefix: string }; signoff: { name: string; cell: string }; waTemplate: string | null; nearby?: Nearby;
  lastCheck: Parameters<typeof RegistrationCard>[0]["lastCheck"]; cbaOnline: boolean; reprint: ReprintDefaults;
  cbaFlag?: Parameters<typeof RegistrationCard>[0]["flag"];
}) {
  const localModeOn = useLocalMode();
  // Old letters (e.g. recorded from paper) have no signature / area officer on record: add mine when viewing or sharing.
  const [ropts, setRopts] = useReprintOptions(reprint);
  const lacks = (n: N) => !n.signed || !n.footer;
  const pdfQ = (n: N) => (lacks(n) ? reprintQuery(ropts, reprint.hasSignature) : "");
  const willSign = reprint.hasSignature && ropts.sign;
  const [sending, setSending] = useState<number | null>(null);
  const [letterEdit, setLetterEditState] = useState<string | null>(null);
  const [needNet, setNeedNet] = useState("");
  const setLetterEdit = (k: string | null) => {
    if (k && localModeOn) {
      const exists = notices.some((x) => x.type === k && !x.voided);
      if (!exists) { location.assign(`/local?u=${encodeURIComponent(`/notices/new?ids=${lead.id}`)}`); return; }
      // editing a letter is done on the server: with a connection, open this business live with the editor open
      const s = getSync();
      if (s.online) { location.assign(liveHref(`/leads/${lead.id}?letter=${k}`)); return; }
      setNeedNet("You're offline. Changing a letter needs a connection; it opens here as soon as you're back online.");
      return;
    }
    setLetterEditState(k);
  };
  // arriving with ?letter=… (from the saved copy): open that letter's editor, then tidy the address
  useEffect(() => {
    if (localModeOn) return;
    const u = new URL(location.href);
    const k = u.searchParams.get("letter");
    if (u.searchParams.has("letter") || u.searchParams.has("_live")) {
      if (k && LETTERS.some((L) => L.key === k)) setLetterEditState(k);
      u.searchParams.delete("letter"); u.searchParams.delete("_live");
      window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
    }
  }, [localModeOn]);
  const issued = notices.filter((x) => !x.voided);
  const router = useRouter();
  const [logOpen, setLogOpen] = useState<null | { kind: string }>(null);
  const lastContact = useMemo(() => activities.filter((a) => a.kind in CONTACT_WORD).sort((a, b) => b.at.localeCompare(a.at))[0], [activities]);
  const [openField, setOpenField] = useState<string | null>(null);
  const [historyBy, setHistoryBy] = useState<number | "all">("all");
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const [resolving, setResolving] = useState(false);
  const [resolveNote, setResolveNote] = useState("");
  const afterSave = useAfterSave();
  const local = useLocalMode();
  const flag = (op: "star" | "unstar" | "resolve" | "reopen", n = "") => start(async () => { const r = await saveFlags([lead.id], op, n); setResolving(false); setResolveNote(""); afterSave(r); });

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
    // arriving from "Go next" after logging the previous business: open the log straight away
    try {
      const o = JSON.parse(sessionStorage.getItem("beat-open-log") ?? "null") as { id: number; kind: string; at: number } | null;
      if (o && o.id === lead.id && Date.now() - o.at < 60_000) { sessionStorage.removeItem("beat-open-log"); setLogOpen({ kind: o.kind }); }
      // just issued a notice for this business and chose "Send it on WhatsApp": open that notice's send screen
      const sn = JSON.parse(sessionStorage.getItem("beat-open-send") ?? "null") as { id: number; at: number } | null;
      const newest = [...issued].sort((x, y) => y.id - x.id)[0];
      if (sn && sn.id === lead.id && Date.now() - sn.at < 120_000 && newest) { sessionStorage.removeItem("beat-open-send"); setSending(newest.id); }
    } catch { /* ignore */ }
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
    const input = { leadId: lead.id, kind: "note", note: note.trim(), at: new Date().toISOString() };
    setNote("");
    setTab("notes");
    start(async () => { afterSave(await saveLog(input)); });
  };

  const fields: { key: string; label: string; value: string; type?: string }[] = [
    { key: "status", label: "Status", value: lead.status },
    { key: "businessStarted", label: "Business started", value: lead.businessStarted ?? "", type: "date" },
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
          {localModeOn ? <span className="flex-1" /> : <PresenceSlot leadId={lead.id} />}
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
        {/* the main thing in the field: log what happened. Call / WhatsApp / Map sit underneath */}
        <div className="flex flex-col gap-2 lg:max-w-lg">
          <button onClick={() => setLogOpen({ kind: "visit" })} className="btn btn-primary min-h-[54px] gap-2.5 text-[16px]">
            <Icon name="edit" size={19} />Log visit or call
          </button>
          <div className="grid grid-cols-3 gap-2">
            {lead.phones ? (
              <a href={`tel:${firstPhone(lead.phones)}`} onClick={call} className={`${ACTION} border border-edge bg-white`}><Icon name="phone" size={18} className="text-brand" /><span className="max-w-full truncate">Call</span></a>
            ) : (
              <button onClick={() => document.getElementById("people")?.scrollIntoView({ block: "center", behavior: "smooth" })} className={`${ACTION} border border-dashed border-edge bg-white text-muted`}><Icon name="phone" size={18} /><span className="max-w-full truncate">Add phone</span></button>
            )}
            <a href={lead.phones ? `https://wa.me/${waNumber(lead.phones)}` : undefined} target="_blank" rel="noreferrer" aria-disabled={!lead.phones} className={`${ACTION} border border-edge bg-white ${lead.phones ? "text-ink" : "pointer-events-none text-muted opacity-60"}`}><Icon name="whatsapp" size={18} className="text-brand" /><span className="max-w-full truncate">WhatsApp</span></a>
            <a href={lead.lat != null ? `https://www.google.com/maps/search/?api=1&query=${lead.lat},${lead.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lead.name} ${lead.address || lead.location} Lahore`)}`} target="_blank" rel="noreferrer" className={`${ACTION} border border-edge bg-white`}><Icon name="pin" size={18} className="text-brand" /><span className="max-w-full truncate">Map</span></a>
          </div>
          {/* where things stand: the last contact and the next follow-up */}
          {lastContact ? (
            <button onClick={() => { setTab("activity"); setTimeout(() => document.getElementById("history")?.scrollIntoView({ behavior: "smooth" }), 50); }}
              className="flex items-start gap-2.5 rounded-xl border border-line bg-white px-3 py-2.5 text-left">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#DCF5E5] text-[#0B6B34]"><Icon name="check" size={13} strokeWidth={3} /></span>
              <span className="min-w-0 flex-1 text-[13px] leading-snug">
                <span className="block"><b className="font-semibold">{CONTACT_WORD[lastContact.kind] ?? "Contacted"}</b> <span className="text-muted">· {timeAgo(lastContact.at)} · <span style={{ color: lastContact.userColor }}>{lastContact.userId === me.id ? "you" : lastContact.userName.split(" ")[0]}</span></span></span>
                {lastContact.categories.length ? <span className="block truncate text-soft">{lastContact.categories.map(short).join(" · ")}</span> : lastContact.note ? <span className="block truncate text-soft">{lastContact.note}</span> : null}
              </span>
              {lead.nextFollowUp ? <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${lead.nextFollowUp <= today ? "bg-[#FFF1D6] text-[#7A4300]" : "bg-paper text-soft"}`}>Follow up {niceDate(lead.nextFollowUp)}</span> : null}
            </button>
          ) : (
            <p className="rounded-xl border border-dashed border-edge px-3 py-2 text-center text-[13px] text-muted">Not contacted yet</p>
          )}
        </div>

        {/* notices: what's been sent (each with its own WhatsApp button), then the next one to issue */}
        <div className="card flex flex-col gap-3 p-3.5">
          {needNet ? (
            <div className="flex items-start gap-2 rounded-xl bg-[#FFF8E8] px-3 py-2 text-[12px] text-[#7A4300]">
              <Icon name="wifiOff" size={14} className="mt-0.5 shrink-0" /><span className="flex-1">{needNet}</span>
              <button onClick={() => setNeedNet("")} aria-label="Dismiss" className="shrink-0"><Icon name="x" size={14} /></button>
            </div>
          ) : null}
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
              {sentList.some(({ n }) => lacks(n)) ? <ReprintOptions d={reprint} o={ropts} set={setRopts} collapsible /> : null}
              {sentList.map(({ L, n }, i) => (
                <div key={n.id} className={`flex flex-col gap-2 rounded-xl border p-3 ${i === 0 ? "border-edge bg-white" : "border-line bg-paper"}`}>
                  <div className="flex items-start gap-2.5">
                    <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: L.color }} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold">{L.label}</span>
                      <span className="block text-[12px] text-muted">Ref {n.refNo} · {dmy(n.issueDate)}{n.batchId ? "" : " · recorded"}</span>
                      {!n.signed ? <span className={`mt-1 inline-block rounded-md px-1.5 py-px text-[11px] font-semibold ${willSign ? "bg-brand-tint text-brand" : "bg-[#FFF1D6] text-[#7A4300]"}`}>{willSign ? "Your signature will be added" : "Unsigned"}</span> : null}
                    </span>
                    <button onClick={() => setLetterEdit(L.key)} aria-label={`Edit ${L.label}`} className="btn btn-ghost min-h-9 w-9 shrink-0 p-0"><Icon name="edit" size={15} /></button>
                  </div>
                  <div className="flex gap-2">
                    <Link href={pdfView(`/api/notices/letter/${n.id}${pdfQ(n) ? "?" + pdfQ(n) : ""}`, `EOBI ${L.label} ${n.refNo} - ${lead.name}`, `/leads/${lead.id}`)} className="btn btn-ghost min-h-10 flex-1 gap-1.5 px-3 text-[13px]"><Icon name="doc" size={16} />View PDF</Link>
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
                <Link href={pdfView(`/api/notices/preview?leadId=${lead.id}&type=${nx.type}`, `Preview: ${letterOf(nx.type).label} - ${lead.name}`, `/leads/${lead.id}`)} className="btn btn-ghost min-h-11 flex-1 px-3 text-[14px]">Preview</Link>
                <Link href={`/notices/new?ids=${lead.id}`} className="btn btn-primary min-h-11 flex-[1.4] px-3 text-[14px]">Issue {letterOf(nx.type).label}</Link>
              </div>
              <button onClick={() => setLetterEdit(nx.type!)} className="self-start text-[12px] font-semibold text-muted underline">Already sent it on paper? Record it</button>
            </div>
          ) : nx.reason && !lead.resolvedAt ? <p className="rounded-xl bg-paper px-3 py-2 text-[13px] text-soft">{nx.reason}</p> : null}

          {/* letters sent before the business was in the app: all of them at once, backdated */}
          {!local && LETTERS.some((L) => !ch[L.key]) ? (
            <Link href={`/leads/${lead.id}/old-notices`} className="flex items-center gap-2.5 rounded-xl border border-line px-3 py-2.5 hover:bg-paper">
              <Icon name="doc" size={18} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold">Add old notices</span><span className="block text-[12px] text-muted">Sent before the app? Add them all at once, with past dates</span></span>
              <Icon name="chevron" size={16} className="shrink-0 -rotate-90 text-muted" />
            </Link>
          ) : null}
        </div>

        <RegistrationCard lead={{ id: lead.id, name: lead.name, address: lead.address, eobiNo: lead.eobiNo }} lastCheck={lastCheck} cbaOnline={cbaOnline} flag={cbaFlag ?? null} />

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

        {/* details: tap a value to change it; it saves by itself */}
        <LeadContacts leadId={lead.id} contacts={contactsOf(lead)} onSaved={() => { if (!local) router.refresh(); }} />
        <div className="flex items-baseline justify-between pt-1">
          <h2 className="font-display text-[16px] font-semibold">Details</h2>
          <span className="text-[12px] text-muted">Tap any detail to change it</span>
        </div>
        <div className="card overflow-hidden lg:grid lg:grid-cols-2">
          {fields.map((f) => (
            <InlineField key={f.key} field={f} leadId={lead.id} unseen={latestUnseen.get(f.key)} display={display}
              open={openField === f.key} onOpen={() => setOpenField(f.key)} onClose={() => setOpenField((o) => (o === f.key ? null : o))}
              onSaved={() => { if (!local) router.refresh(); }} />
          ))}
        </div>
        <LeadPosition lead={lead} local={local} />

      </div>

      {/* history */}
      <div id="history" className="flex scroll-mt-4 flex-col gap-3 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto lg:pr-1">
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
      {sending ? <SendWhatsApp lead={{ id: lead.id, name: lead.name, phones: lead.phones }} notices={issued.filter((x) => x.id === sending)} office={office} signoff={signoff} template={waTemplate}
        pdfQuery={(() => { const n = issued.find((x) => x.id === sending); return n ? pdfQ(n) : ""; })()}
        printWith={(() => { const n = issued.find((x) => x.id === sending); return n && lacks(n) ? <ReprintOptions d={reprint} o={ropts} set={setRopts} collapsible /> : null; })()}
        onClose={() => { setSending(null); router.refresh(); }} /> : null}
      {logOpen ? <QuickLog lead={{ id: lead.id, name: lead.name, status: lead.status, ips: lead.insuredPersons, contactPerson: lead.contactPerson, phones: lead.phones, businessStarted: lead.businessStarted, geo: lead.geo ?? "", contacts: contactsOf(lead) }} today={today} initialKind={logOpen.kind} nearby={nearby} onClose={() => { setLogOpen(null); router.refresh(); }} /> : null}
    </div>
  );
}

function highlightMentions(text: string) {
  return text.split(/(@\w+)/g).map((p, i) => (p.startsWith("@") ? <b key={i} className="font-semibold text-[#6D28D9]">{p}</b> : p));
}

function PresenceSlot({ leadId }: { leadId: number }) {
  return <span className="flex-1 flex justify-center"><Live leadId={leadId} showPresence /></span>;
}

type DetailField = { key: string; label: string; value: string; type?: string };
type Unseen = { userName: string; userColor: string; at: string; oldValue: string | null };

/**
 * One detail. Tap it to change it in place; it saves when you tap away, press Enter, or leave the page
 * (a status, date or choice saves as soon as it's picked). Escape puts it back.
 */
/** How a change to each detail reads in the sync list ("Contact person changed"). */
const FIELD_WORD: Record<string, string> = { contacts: "People", status: "Status", contactPerson: "Contact person", phones: "Phone", businessStarted: "Business started", nextFollowUp: "Follow-up", followUpNote: "Follow-up note", insuredPersons: "IPs", eobiNo: "EOBI no.", address: "Address", location: "Building", area: "Area", name: "Name" };

function InlineField({ field: f, leadId, unseen: u, display, open, onOpen, onClose, onSaved }: {
  field: DetailField; leadId: number; unseen?: Unseen; display: (key: string, v: string | null) => string;
  open: boolean; onOpen: () => void; onClose: () => void; onSaved: () => void;
}) {
  const [value, setValue] = useState(f.value);   // what's shown (updated straight away when saved)
  const [draft, setDraft] = useState(f.value);
  const [state, setState] = useState<"" | "saving" | "saved" | "queued" | "error">("");
  const [err, setErr] = useState("");
  const saved = useRef(f.value);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const inflight = useRef<string | null>(null); // a value already on its way, so it isn't sent twice
  useEffect(() => { if (!open) { setValue(f.value); setDraft(f.value); saved.current = f.value; } }, [f.value]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (v: string, close = true) => {
    const next = f.type === "tel" || f.type === "text" || !f.type ? v.trim() : v;
    if (next === saved.current) { if (close) onClose(); return; }
    if (f.key === "name" && !next) { setErr("A business needs a name."); setState("error"); return; }
    if (f.type === "number" && next && !/^\d+$/.test(next)) { setErr("Enter a whole number."); setState("error"); return; }
    setState("saving"); setErr(""); inflight.current = next;
    const patch: Record<string, unknown> = f.key.startsWith("extra.") ? { extra: { [f.key.slice(6)]: next } } : { [f.key]: next };
    try {
      const r = await savePatch(leadId, patch, FIELD_WORD[f.key] ?? f.label);
      if (r.error) throw new Error(r.error);
      saved.current = next; setValue(next); setDraft(next); setState(r.queued ? "queued" : "saved");
      if (close) onClose();
      onSaved();
      setTimeout(() => setState((st) => (st === "saved" || st === "queued" ? "" : st)), r.queued ? 3500 : 2000);
    } catch (e) { inflight.current = null; setErr((e as Error).message || "Couldn't save. Check your connection."); setState("error"); }
  };

  // closing the page, going back or switching apps mid-edit still saves: the browser sends it even as the page goes
  const beacon = () => {
    const v = f.type === "date" || f.key === "status" ? draftRef.current : draftRef.current.trim();
    if (v === saved.current || v === inflight.current || (f.key === "name" && !v) || (f.type === "number" && v && !/^\d+$/.test(v))) return;
    const patch = f.key.startsWith("extra.") ? { extra: { [f.key.slice(6)]: v } } : { [f.key]: v };
    if (navigator.sendBeacon?.(`/api/leads/${leadId}`, new Blob([JSON.stringify(patch)], { type: "application/json" }))) saved.current = v;
  };
  useEffect(() => {
    if (!open) return;
    const hidden = () => { if (document.visibilityState === "hidden") beacon(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", beacon);
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", beacon); beacon(); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancel = () => { setDraft(saved.current); setState(""); setErr(""); onClose(); };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); cancel(); }
    if (e.key === "Enter" && f.key !== "address") { e.preventDefault(); void save(draft); }
  };
  const shown = f.key === "status" ? statusOf(value).label : f.type === "date" ? (value ? dmy(value) : "") : value;
  const input = "w-full rounded-lg border border-brand bg-white px-2.5 py-2 text-[15px] font-medium outline-none shadow-[0_0_0_3px_rgba(14,90,60,0.12)]";

  return (
    <div id={`field-${f.key}`} className="flex gap-2.5 border-b border-[#F1F3F0] last:border-0" style={{ background: open ? "#F7FAF8" : u ? "#F3FAF9" : undefined }}>
      <span className="w-[3px] shrink-0 rounded-r" style={{ background: open ? "#0E5A3C" : u ? u.userColor : "transparent" }} />
      <div className="min-w-0 flex-1 py-2.5 pr-3">
        <span className="flex items-center justify-between gap-2">
          <span className="label">{f.label}</span>
          {state === "saving" ? <span className="text-[11px] font-semibold text-muted">Saving…</span>
            : state === "saved" ? <span className="flex items-center gap-1 text-[11px] font-semibold text-brand"><Icon name="check" size={12} strokeWidth={3} />Saved</span>
            : state === "queued" ? <span className="flex items-center gap-1 text-[11px] font-semibold text-[#7A4D00]"><Icon name="check" size={12} strokeWidth={3} />Saved on phone</span>
            : u && !open ? <span className="text-[11px] font-semibold" style={{ color: u.userColor }}>{u.userName.split(" ")[0]} · {timeAgo(u.at)}</span> : null}
        </span>
        {open ? (
          <div className="mt-1 flex flex-col gap-1">
            {f.key === "status" ? (
              <select autoFocus className={input} value={draft} onChange={(e) => { setDraft(e.target.value); void save(e.target.value); }} onKeyDown={keys}>
                {STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            ) : f.type === "date" ? (
              <div className="flex gap-2">
                <input autoFocus type="date" className={input} value={draft} onChange={(e) => { setDraft(e.target.value); if (e.target.value) void save(e.target.value); }} onKeyDown={keys} />
                {saved.current ? <button onClick={() => { setDraft(""); void save(""); }} className="btn btn-ghost min-h-10 shrink-0 px-3 text-[13px]">Clear</button> : null}
              </div>
            ) : f.key === "address" ? (
              <textarea autoFocus rows={3} className={input} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => void save(draft)} onKeyDown={keys} />
            ) : (
              <input autoFocus className={input} value={draft} onChange={(e) => { setDraft(e.target.value); if (state === "error") setState(""); }} onBlur={() => void save(draft)} onKeyDown={keys}
                type={f.type === "tel" ? "tel" : "text"} inputMode={f.type === "number" ? "numeric" : f.type === "tel" ? "tel" : undefined} enterKeyHint="done"
                placeholder={f.type === "tel" ? "03xx-xxxxxxx (add more with a comma)" : ""} />
            )}
            {state === "error" ? <span className="text-[12px] font-medium text-red-700">{err}</span>
              : f.key === "status" || f.type === "date"
                ? <span className="flex items-center gap-3 text-[11px] text-muted">Saves as soon as you pick.<button onClick={cancel} className="font-semibold text-brand">Close</button></span>
                : <span className="text-[11px] text-muted">Saves when you tap away{f.key === "address" ? "" : " or press Enter"}.</span>}
          </div>
        ) : (
          <button onClick={onOpen} className="group -mx-1 mt-0.5 flex w-[calc(100%+0.5rem)] items-start justify-between gap-2 rounded-md px-1 py-0.5 text-left hover:bg-paper" aria-label={`Change ${f.label}`}>
            <span className="min-w-0 flex-1">
              {u ? <span className="block text-[12px] text-[#8A938C] line-through">{display(f.key, u.oldValue)}</span> : null}
              <span className={`block break-words text-[14px] font-medium ${shown ? "" : "text-muted"}`}>{shown || "Tap to add"}</span>
            </span>
            <Icon name="edit" size={13} className="mt-1 shrink-0 text-[#B8C0B9] opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
        )}
      </div>
    </div>
  );
}

