"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { statusOf, suggestStatus } from "@/lib/constants";
import { Icon } from "./Icon";
import { useBackClose } from "./useBackClose";
import { addDays, niceDate } from "@/lib/dates";
import { saveLog } from "@/lib/local/actions";
import { DESIGNATIONS, personLabel, type Contact } from "@/lib/contacts";

export type Nearby = { building: string; left?: number; next: { id: number; name: string; where: string }[] };

const KINDS = [
  { key: "visit", label: "Visit" }, // "visit" (we went to them) or "visit_in" (they came to us), picked below
  { key: "call_out", label: "I called" },
  { key: "call_in", label: "They called" },
  { key: "whatsapp", label: "WhatsApp" },
];

/** Who they met. "None" means nobody useful was there / nobody answered. Saved as the usual categories. */
const WHO = [
  { cat: "Spoke to owner", label: "Owner" },
  { cat: "Spoke to manager", label: "Manager" },
  { cat: "Spoke to staff", label: "Staff" },
];

/** What happened, one tap. `days` is the follow-up it suggests; `then` a next step it suggests. */
const OUTCOMES: { cat: string; label: string; hint: string; tone: "good" | "wait" | "bad" | "end"; days: number | null; then?: string }[] = [
  { cat: "Will register", label: "Will register", hint: "Agreed to register", tone: "good", days: 3 },
  { cat: "Documents requested", label: "Asked for documents", hint: "We asked for their papers", tone: "wait", days: 3 },
  { cat: "Documents received", label: "Got documents", hint: "Papers collected", tone: "good", days: 3 },
  { cat: "Asked for time", label: "Asked for time", hint: "Said come back later", tone: "wait", days: 7 },
  { cat: "Refused", label: "Refused", hint: "Won't register", tone: "bad", days: 3, then: "Send letter" },
  { cat: "Closed / not found", label: "Closed / not found", hint: "Shop shut or moved", tone: "end", days: null },
  { cat: "Below 5 employees", label: "Under 5 staff", hint: "Not covered", tone: "end", days: null },
];
const TONE = {
  good: "border-[#9BD3B2] bg-[#EEF9F1] text-[#0B5A33]",
  wait: "border-[#F0D39B] bg-[#FFF8EA] text-[#7A4D00]",
  bad: "border-[#F2B8B0] bg-[#FFF1EF] text-[#9A2A1C]",
  end: "border-edge bg-[#F5F6F4] text-soft",
};
const TONE_ON = { good: "border-[#0E7A45] bg-[#0E7A45] text-white", wait: "border-[#B7791F] bg-[#B7791F] text-white", bad: "border-[#C0392B] bg-[#C0392B] text-white", end: "border-[#5B675F] bg-[#5B675F] text-white" };

/** "Spoke to manager" → "Manager" for short summaries */
export const short = (c: string) => c.replace(/^Spoke to (\w)/, (_, x: string) => x.toUpperCase());

const NEXT = ["Visit again", "Send letter", "Plan B", "Escalate to RH"];
const FOLLOWS: { label: string; days: number | null }[] = [
  { label: "None", days: null }, { label: "Tomorrow", days: 1 }, { label: "3 days", days: 3 }, { label: "1 week", days: 7 }, { label: "2 weeks", days: 14 },
];

/**
 * Logging a call or visit in three taps: who did you meet, what happened, when to follow up
 * (picked for you from the answer). Name, IPs and a note are optional. After saving, it offers the
 * next business in the same building that nobody has contacted yet.
 */
export function QuickLog({ lead, today, initialKind, nearby, onClose }: {
  lead: { id: number; name: string; status: string; ips?: number | null; contactPerson?: string; phones?: string; businessStarted?: string | null; geo?: string; contacts?: Contact[] };
  today: string; initialKind: string; nearby?: Nearby; onClose: () => void;
}) {
  useBackClose(onClose);
  const router = useRouter();
  // walking a building: swap this business for the next one in place, so Back still returns to the list
  const goNext = (id: number) => {
    // drop this sheet's history entry first (that closes the sheet), then swap the page once it's gone
    try { sessionStorage.setItem("beat-open-log", JSON.stringify({ id, kind: "visit", at: Date.now() })); } catch { /* private mode */ }
    window.addEventListener("popstate", () => setTimeout(() => router.replace(`/leads/${id}`), 0), { once: true });
    window.history.back();
  };
  const [kind, setKind] = useState(KINDS.some((k) => k.key === initialKind) || initialKind === "visit_in" ? initialKind : "visit");
  const isVisit = kind === "visit" || kind === "visit_in";
  // at their premises and the business isn't pinned yet: where I'm standing becomes its position (Near me)
  const wantPos = kind === "visit" && lead.geo !== "site" && lead.geo !== "map";
  const [gps, setGps] = useState<{ lat: number; lng: number; acc: number } | null>(null);
  const [gpsState, setGpsState] = useState<"idle" | "finding" | "denied" | "off">("idle");
  useEffect(() => {
    if (!wantPos || gpsState !== "idle" || !("geolocation" in navigator)) return;
    setGpsState("finding");
    navigator.geolocation.getCurrentPosition(
      (p) => { setGps({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }); setGpsState("idle"); },
      (e) => setGpsState(e.code === 1 ? "denied" : "idle"),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 30_000 },
    );
  }, [wantPos]); // eslint-disable-line react-hooks/exhaustive-deps
  const pinIt = wantPos && gpsState !== "off" && !!gps && gps.acc <= 100;
  const cameIn = kind === "visit_in"; // they came to our office
  const isCall = !isVisit;
  const [who, setWho] = useState<string | null>(null); // a WHO cat, or "none"
  const [noOne, setNoOne] = useState("Not available");  // what "none" means: Not available / No answer / Wrong number
  // the person met (one of the business's people, or someone new, who then joins them) and when it started
  const people = lead.contacts ?? [];
  const [person, setPerson] = useState<string | null>(null); // a person's id, "new", or none
  const [pName, setPName] = useState("");
  const [pDesig, setPDesig] = useState("");
  const [pPhone, setPPhone] = useState("");
  const [started, setStarted] = useState(lead.businessStarted ?? "");
  const [details, setDetails] = useState(true);
  const startedChanged = started !== (lead.businessStarted ?? "");
  const choose = (id: string | null) => {
    setPerson(id);
    const c = people.find((x) => x.id === id);
    setPName(c?.name ?? ""); setPDesig(c?.designation ?? ""); setPPhone(c?.phone ?? "");
  };
  const metPerson = person && pName.trim() ? { name: pName.trim(), designation: pDesig.trim(), phone: pPhone.trim() } : null;
  const nameChanged = !!metPerson, phoneChanged = false;
  const [outcome, setOutcome] = useState<string | null>(null);
  const [next, setNext] = useState<string[]>([]);
  const [follow, setFollow] = useState<number | null | "pick">(3);
  const [pickDate, setPickDate] = useState(addDays(today, 3));
  const [touchedFollow, setTouchedFollow] = useState(false);
  const [touchedNext, setTouchedNext] = useState(false);
  const [ips, setIps] = useState("");
  const [note, setNote] = useState("");
  const [more, setMore] = useState(false);
  const [applyStatus, setApplyStatus] = useState(true);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState<null | { offline: boolean; follow: string | null }>(null);

  // pick sensible follow-up and next step from the answers, unless they've chosen their own
  const suggest = (w: string | null, o: string | null) => {
    const oc = OUTCOMES.find((x) => x.cat === o);
    if (!touchedFollow) setFollow(w === "none" ? 1 : oc ? oc.days : 3);
    if (!touchedNext) setNext(w === "none" && kind === "visit" ? ["Visit again"] : oc?.then ? [oc.then] : []);
  };
  const pickWho = (w: string) => { const v = who === w ? null : w; setWho(v); if (v === "none") setOutcome(null); suggest(v, v === "none" ? null : outcome); };
  const pickOutcome = (o: string) => { const v = outcome === o ? null : o; setOutcome(v); suggest(who, v); };

  const cats = useMemo(() => [
    ...(who === "none" ? [isCall ? noOne : "Not available"] : who ? [who] : []),
    ...(outcome ? [outcome] : []),
    ...next,
  ], [who, noOne, outcome, next, isCall]);
  const suggested = suggestStatus(cats);
  const showSuggest = !!suggested && suggested !== lead.status;
  const followDate = follow === "pick" ? pickDate : follow === null ? null : addDays(today, follow);
  const canSave = !!(who || outcome || note.trim() || ips.trim() || nameChanged || phoneChanged || startedChanged);
  const kindWord = isVisit ? "visit" : kind === "whatsapp" ? "message" : "call";
  const outcomes = cameIn ? OUTCOMES.filter((o) => o.cat !== "Closed / not found") : OUTCOMES;

  const [saveErr, setSaveErr] = useState("");
  const save = () => start(async () => {
    const input = {
      leadId: lead.id, kind, categories: cats, note: note.trim(), followUp: followDate,
      insuredPersons: ips.trim() ? Math.max(0, Math.round(Number(ips))) : undefined,
      contact: metPerson,
      businessStarted: startedChanged ? (started || null) : undefined,
      status: showSuggest && applyStatus ? suggested : null, at: new Date().toISOString(),
      pos: pinIt && gps ? { lat: +gps.lat.toFixed(6), lng: +gps.lng.toFixed(6), acc: Math.round(gps.acc) } : null,
    };
    // saved on the phone at once; sent now if a connection works, otherwise as soon as one does
    const r = await saveLog(input);
    if (r.error) { setSaveErr(r.error); return; }
    setSaved({ offline: r.queued, follow: followDate });
  });

  const tile = (on: boolean) => `flex min-h-12 items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-center text-[14px] font-semibold leading-tight transition-colors ${on ? "border-brand bg-brand text-white" : "border-edge bg-white text-ink"}`;
  const step = (n: number, label: string, done: boolean) => (
    <span className="flex items-center gap-2">
      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${done ? "bg-brand text-white" : "bg-[#E4E8E3] text-soft"}`}>{done ? <Icon name="check" size={11} strokeWidth={3.5} /> : n}</span>
      <span className="text-[14px] font-semibold">{label}</span>
    </span>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center lg:items-center" role="dialog" aria-modal="true" aria-label={`Log ${kindWord}`}>
      <button className="absolute inset-0 bg-[rgba(15,26,20,0.38)]" aria-label="Close" onClick={onClose} />
      <div className="sheet-enter relative flex max-h-[94dvh] w-full max-w-xl flex-col rounded-t-3xl bg-white shadow-[0_-8px_30px_rgba(0,0,0,0.12)] lg:max-w-lg lg:rounded-3xl">
        {saved ? (
          <div className="safe-bottom flex flex-col gap-4 overflow-y-auto px-5 pb-4 pt-6">
            <div className="flex flex-col items-center gap-2 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#DCF5E5] text-[#0B6B34]"><Icon name="check" size={30} strokeWidth={3} /></span>
              <div className="font-display text-xl font-semibold">{kindWord[0].toUpperCase() + kindWord.slice(1)} saved</div>
              <p className="text-[13px] text-soft">
                {lead.name}{saved.follow ? <> · follow up <b className="text-ink">{niceDate(saved.follow)}</b></> : null}
              </p>
              {saved.offline ? <p className="rounded-lg bg-[#FFF8EA] px-3 py-1.5 text-[12px] font-medium text-[#7A4D00]">Saved on this phone. It will sync by itself as soon as there&apos;s a good connection.</p> : null}
            </div>
            {kind === "visit" && nearby?.next.length ? (
              <div className="flex flex-col gap-2 rounded-2xl border border-line bg-paper p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] font-semibold">Next in {nearby.building}</span>
                  <span className="text-[12px] text-muted">{nearby.left} not contacted yet</span>
                </div>
                {nearby.next.map((n, i) => (
                  <button key={n.id} onClick={() => goNext(n.id)}
                    className={`flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 py-2 text-left ${i === 0 ? "border-brand bg-white shadow-[0_0_0_3px_rgba(14,90,60,0.1)]" : "border-line bg-white"}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-semibold">{n.name}</span>
                      {n.where ? <span className="block text-[12px] text-muted">{n.where}</span> : null}
                    </span>
                    <span className="shrink-0 text-[13px] font-semibold text-brand">{i === 0 ? "Go next ›" : "›"}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <button onClick={onClose} className="btn btn-primary min-h-12">Done</button>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-3 overflow-y-auto px-5 pb-3 pt-2 lg:px-6 lg:pt-5">
              <span className="mx-auto h-[5px] w-10 shrink-0 rounded bg-[#D3D8D2] lg:hidden" />
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-display text-xl font-semibold">Log {kindWord}</div>
                  <div className="truncate text-[13px] text-muted">{lead.name}</div>
                </div>
                <button onClick={onClose} aria-label="Close" className="btn btn-ghost min-h-10 w-10 shrink-0 p-0"><Icon name="x" size={18} /></button>
              </div>
              <div role="radiogroup" aria-label="What kind" className="grid grid-cols-4 gap-1 rounded-xl bg-[#EEF1ED] p-1">
                {KINDS.map((k) => (
                  <button key={k.key} role="radio" aria-checked={k.key === "visit" ? isVisit : kind === k.key} onClick={() => { if (!(k.key === "visit" && isVisit)) setKind(k.key); if (k.key !== "visit" && who === "none") setWho(null); }}
                    className={`min-h-9 rounded-lg px-1 text-[12px] font-semibold leading-tight ${(k.key === "visit" ? isVisit : kind === k.key) ? "bg-white text-ink shadow-sm" : "text-soft"}`}>{k.label}</button>
                ))}
              </div>
              {isVisit ? (
                <div role="radiogroup" aria-label="Who visited" className="grid grid-cols-2 gap-2">
                  {[
                    { k: "visit", icon: "pin" as const, label: "We visited them", sub: "At their premises" },
                    { k: "visit_in", icon: "home" as const, label: "They visited us", sub: "Came to our office" },
                  ].map((v) => {
                    const on = kind === v.k;
                    return (
                      <button key={v.k} role="radio" aria-checked={on} onClick={() => { setKind(v.k); if (v.k === "visit_in" && who === "none") setWho(null); if (v.k === "visit_in" && outcome === "Closed / not found") setOutcome(null); }}
                        className={`flex min-h-14 items-center gap-2.5 rounded-xl border-2 px-3 py-2 text-left ${on ? "border-brand bg-brand-wash" : "border-edge bg-white"}`}>
                        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${on ? "bg-brand text-white" : "bg-[#EEF1ED] text-soft"}`}><Icon name={v.icon} size={16} /></span>
                        <span className="min-w-0">
                          <span className="block text-[14px] font-semibold leading-tight">{v.label}</span>
                          <span className="block text-[11px] leading-tight text-muted">{v.sub}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {wantPos && gpsState !== "denied" ? (
                <div className="flex items-center gap-2 rounded-xl bg-paper px-3 py-2 text-[12px] text-soft">
                  <Icon name="locate" size={15} className={`shrink-0 ${pinIt ? "text-brand" : "text-muted"}`} />
                  <span className="min-w-0 flex-1">
                    {gpsState === "off" ? "Won't save your location this time."
                      : pinIt ? <>Saves where you are as this business&apos;s position, for Near me (±{Math.round(gps!.acc)} m).</>
                      : gps ? <>Your location is too rough to pin it (±{Math.round(gps.acc)} m).</>
                      : "Getting your location to pin this business on the map…"}
                  </span>
                  {pinIt || gpsState === "off" ? <button onClick={() => setGpsState(gpsState === "off" ? "idle" : "off")} className="shrink-0 font-semibold text-brand">{gpsState === "off" ? "Save it" : "Don't"}</button> : null}
                </div>
              ) : null}

              {/* 1 · who */}
              <section className="flex flex-col gap-2">
                {step(1, isCall ? "Who did you speak to?" : cameIn ? "Who came?" : "Who did you meet?", !!who)}
                <div className={`grid gap-2 ${cameIn ? "grid-cols-3" : "grid-cols-2"}`}>
                  {WHO.map((w) => <button key={w.cat} onClick={() => pickWho(w.cat)} aria-pressed={who === w.cat} className={tile(who === w.cat)}>{w.label}</button>)}
                  {cameIn ? null : <button onClick={() => pickWho("none")} aria-pressed={who === "none"} className={tile(who === "none")}>{isCall ? "No one" : "No one there"}</button>}
                </div>
                {who === "none" && isCall ? (
                  <div className="flex gap-1.5">
                    {["No answer", "Not available", "Wrong number"].map((x) => (
                      <button key={x} onClick={() => setNoOne(x)} className={`chip min-h-9 flex-1 justify-center px-2 text-[13px] ${noOne === x ? "chip-on" : ""}`}>{x}</button>
                    ))}
                  </div>
                ) : null}
              </section>

              {/* 2 · what happened */}
              {who !== "none" ? (
                <section className="flex flex-col gap-2">
                  {step(2, "What happened?", !!outcome)}
                  <div className="grid grid-cols-2 gap-2">
                    {outcomes.map((o) => {
                      const on = outcome === o.cat;
                      return (
                        <button key={o.cat} onClick={() => pickOutcome(o.cat)} aria-pressed={on}
                          className={`flex min-h-14 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors ${on ? TONE_ON[o.tone] : TONE[o.tone]}`}>
                          <span className="flex items-center gap-1.5 text-[14px] font-semibold leading-tight">{on ? <Icon name="check" size={14} strokeWidth={3} /> : null}{o.label}</span>
                          <span className={`text-[11px] leading-tight ${on ? "text-white/85" : "opacity-75"}`}>{o.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {/* 3 · follow up */}
              <section className="flex flex-col gap-2">
                {step(who === "none" ? 2 : 3, "Follow up", touchedFollow || !!who || !!outcome)}
                <div className="flex flex-wrap gap-1.5">
                  {FOLLOWS.map((f) => (
                    <button key={f.label} onClick={() => { setFollow(f.days); setTouchedFollow(true); }} className={`chip min-h-10 px-3 text-[13px] ${follow === f.days ? "chip-on" : ""}`}>{f.label}</button>
                  ))}
                  <button onClick={() => { setFollow("pick"); setTouchedFollow(true); }} className={`chip min-h-10 px-3 text-[13px] ${follow === "pick" ? "chip-on" : ""}`}>Pick date</button>
                </div>
                {follow === "pick" ? <input type="date" className="input" value={pickDate} min={today} onChange={(e) => setPickDate(e.target.value)} /> : null}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[12px] font-semibold text-muted">Then:</span>
                  {NEXT.map((n) => {
                    const on = next.includes(n);
                    const planB = n === "Plan B";
                    return (
                      <button key={n} onClick={() => { setTouchedNext(true); setNext((c) => (on ? c.filter((x) => x !== n) : [...c, n])); }} aria-pressed={on}
                        className={`inline-flex min-h-9 items-center gap-1 rounded-full border px-3 text-[12px] font-semibold ${on ? (planB ? "border-[#7C3AED] bg-[#7C3AED] text-white" : "border-brand bg-brand text-white") : planB ? "border-[#C4B5FD] bg-[#F5F3FF] text-[#5B21B6]" : "border-edge bg-white text-soft"}`}>
                        {on ? <Icon name="check" size={12} strokeWidth={3} /> : null}{n}
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* the person met, and when the business started: saved to the business */}
              <section className="flex flex-col gap-2 rounded-xl border border-edge p-3">
                <button onClick={() => setDetails(!details)} aria-expanded={details} className="flex items-center gap-2 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-semibold">{isVisit ? (cameIn ? "Who came?" : "Who did you meet?") : kind === "whatsapp" ? "Who did you message?" : "Who did you speak to?"}</span>
                    {details ? null : (
                      <span className="block truncate text-[12px] text-muted">
                        {[metPerson ? personLabel(metPerson) : "Not said", started ? `started ${niceDate(started)}` : "start date not set"].join(" · ")}
                      </span>
                    )}
                  </span>
                  {metPerson || startedChanged ? <span className="shrink-0 rounded-full bg-brand-tint px-2 py-0.5 text-[11px] font-semibold text-brand">Updated</span> : null}
                  <span className="shrink-0 text-[13px] font-semibold text-brand">{details ? "Done" : "Edit"}</span>
                </button>
                {details ? (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Person">
                      {people.map((c) => (
                        <button key={c.id} role="radio" aria-checked={person === c.id} onClick={() => choose(person === c.id ? null : c.id)}
                          className={`chip !min-h-9 max-w-full gap-1 ${person === c.id ? "chip-on" : ""}`}>
                          <span className="truncate">{c.name || c.phone}</span>{c.designation ? <span className={person === c.id ? "opacity-80" : "text-muted"}>· {c.designation}</span> : null}
                        </button>
                      ))}
                      <button role="radio" aria-checked={person === "new"} onClick={() => { choose(person === "new" ? null : "new"); if (person !== "new" && who) setPDesig(WHO.find((w) => w.cat === who)?.label ?? ""); }}
                        className={`chip !min-h-9 gap-1 ${person === "new" ? "chip-on" : ""}`}><Icon name="plus" size={14} />{people.length ? "Someone else" : "Add the person"}</button>
                    </div>
                    {person ? (
                      <div className="flex flex-col gap-2 rounded-xl bg-paper p-2.5">
                        {person === "new" ? (
                          <label className="flex flex-col gap-0.5"><span className="label">Name</span>
                            <input className="input" autoFocus value={pName} onChange={(e) => setPName(e.target.value)} placeholder="e.g. Ali Raza" autoComplete="off" /></label>
                        ) : null}
                        <label className="flex flex-col gap-0.5"><span className="label">Designation</span>
                          <input className="input" list="ql-designations" value={pDesig} onChange={(e) => setPDesig(e.target.value)} placeholder="Owner, Manager, HR…" autoComplete="off" /></label>
                        <datalist id="ql-designations">{DESIGNATIONS.map((d) => <option key={d} value={d} />)}</datalist>
                        <label className="flex flex-col gap-0.5"><span className="label">Number</span>
                          <input className="input" type="tel" inputMode="tel" value={pPhone} onChange={(e) => setPPhone(e.target.value)} placeholder="03xx-xxxxxxx" autoComplete="off" /></label>
                        <span className="text-[11px] text-muted">{person === "new" ? "Added to this business's people." : "Changes are saved to this person."}</span>
                      </div>
                    ) : null}
                    <label className="flex flex-col gap-0.5"><span className="label">Business started on</span>
                      <input className="input" type="date" value={started} max={today} onChange={(e) => setStarted(e.target.value)} /></label>
                  </div>
                ) : null}
              </section>

              {/* optional details */}
              {more || note || ips ? (
                <section className="flex flex-col gap-2 rounded-xl bg-paper p-3">
                  <textarea className="input" rows={2} autoFocus={more && !note} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note: what they said, staff count, promises… @mention a colleague" />
                  <label className="flex items-center gap-2">
                    <span className="text-[13px] font-semibold text-soft">IPs counted</span>
                    <input className="input w-24" type="number" inputMode="numeric" min={0} value={ips} onChange={(e) => setIps(e.target.value)} placeholder={lead.ips != null ? String(lead.ips) : "—"} />
                    {lead.ips != null ? <span className="text-[12px] text-muted">now {lead.ips}</span> : null}
                  </label>
                </section>
              ) : (
                <button onClick={() => setMore(true)} className="flex min-h-11 items-center gap-2 rounded-xl border border-dashed border-edge px-3 text-[13px] font-semibold text-soft">
                  <Icon name="edit" size={15} />Add a note or IPs count <span className="font-normal text-muted">(optional)</span>
                </button>
              )}

              {showSuggest ? (
                <button onClick={() => setApplyStatus(!applyStatus)} className="flex items-center gap-2.5 rounded-xl border border-dashed border-[#9CC7AE] bg-brand-wash px-3 py-2.5 text-left">
                  <span className="flex-1 text-[13px]">Change status to <b className="font-semibold">{statusOf(suggested!).label}</b></span>
                  <span className={`flex h-6 w-10 rounded-full p-0.5 ${applyStatus ? "justify-end bg-brand" : "justify-start bg-[#C9CFC8]"}`}><span className="h-5 w-5 rounded-full bg-white" /></span>
                </button>
              ) : null}
            </div>

            {/* always-visible save bar with a one-line summary */}
            <div className="safe-bottom flex flex-col gap-1.5 border-t border-line bg-white px-5 pb-3 pt-2.5 lg:rounded-b-3xl lg:px-6">
              <p className="truncate text-center text-[12px] text-muted">
                {canSave ? [...(cameIn ? ["Came to office"] : []), ...cats.map(short), followDate ? `follow up ${niceDate(followDate)}` : "no follow-up"].join(" · ") : cameIn ? "Tap who came to start" : "Tap who you met to start"}
              </p>
              {saveErr ? <p className="text-[13px] font-medium text-red-700">{saveErr}</p> : null}
              <button className="btn btn-primary min-h-12 text-[16px]" disabled={pending || !canSave} onClick={save}>{pending ? "Saving…" : `Save ${kindWord}`}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
