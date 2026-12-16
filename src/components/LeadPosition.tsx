"use client";
import { useRef, useState } from "react";
import { liveHref, useSync } from "@/lib/local/status";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { MapPicker, parseLocation } from "./MapPicker";
import { clearPositionAction, linkPositionAction, setPositionAction } from "@/app/near/actions";

const SAID: Record<string, string> = {
  site: "Pinned on site",
  map: "Set on the map",
  finder: "From Lead Finder (Google Maps)",
  building: "Its building's position",
  lookup: "Building found by name, approximate",
};

/** Where the business is, for Near me: see it, pin it where I'm standing, set it on the map, or take it off. */
export function LeadPosition({ lead, local }: { lead: { id: number; lat?: number | null; lng?: number | null; geo?: string }; local: boolean }) {
  const router = useRouter();
  const has = lead.lat != null && lead.lng != null;
  const [mode, setMode] = useState<null | "map">(null);
  const [spot, setSpot] = useState<[number, number] | null>(has ? [lead.lat!, lead.lng!] : null);
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [reading, setReading] = useState<"" | "busy" | "ok" | "approx" | "bad">("");
  const seq = useRef(0);

  // coordinates in the text are read straight away; a share link (maps.app.goo.gl/…) is followed on the server
  const onPaste = async (text: string) => {
    setPaste(text);
    const t = text.trim();
    const c = parseLocation(t);
    if (c) { setSpot(c); setReading("ok"); return; }
    if (!/^https?:\/\//i.test(t)) { setReading(""); return; }
    const n = ++seq.current;
    setReading("busy");
    const r = await linkPositionAction(t);
    if (n !== seq.current) return;
    if (r.lat != null && r.lng != null) { setSpot([r.lat, r.lng]); setReading(r.approx ? "approx" : "ok"); setMsg(""); }
    else { setReading("bad"); setMsg(`${r.error ?? "Couldn't read that link."}${r.detail ? `\n(${r.detail})` : ""}`); }
  };

  const save = async (p: { lat: number; lng: number }, source: "site" | "map") => {
    const r = await setPositionAction(lead.id, p, source);
    setBusy("");
    if (r.error) { setMsg(r.error); return; }
    setMsg(r.shared ? `Saved. ${r.shared} other business${r.shared === 1 ? "" : "es"} at the same building, plot or address ${r.shared === 1 ? "was" : "were"} placed too.` : "Saved.");
    setMode(null); router.refresh();
  };
  const here = () => {
    if (!("geolocation" in navigator)) { setMsg("This phone can't share its location."); return; }
    setBusy("here"); setMsg("");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (p.coords.accuracy > 100) { setBusy(""); setMsg(`Your location is too rough to pin it (±${Math.round(p.coords.accuracy)} m). Step outside and try again, or set it on the map.`); return; }
        save({ lat: p.coords.latitude, lng: p.coords.longitude }, "site");
      },
      (e) => { setBusy(""); setMsg(e.code === 1 ? "Location is blocked for this app. Allow it in the browser's site settings." : "Couldn't get your location. Try again outside."); },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  };
  const clear = async () => {
    setBusy("clear");
    const r = await clearPositionAction(lead.id);
    setBusy("");
    if (r.error) setMsg(r.error); else { setMsg("Taken off the map."); router.refresh(); }
  };

  return (
    <div className="card flex flex-col gap-2.5 p-3.5" id="position">
      <div className="flex items-center gap-2.5">
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${has ? "bg-brand-tint text-brand" : "bg-paper text-muted"}`}><Icon name="locate" size={16} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold">{has ? "On the map" : "Not on the map yet"}</span>
          <span className="block text-[12px] text-muted">{has ? SAID[lead.geo ?? ""] ?? "Position saved" : "Pin it so it shows in Near me"}</span>
        </span>
        {has ? <a href={`https://www.google.com/maps/search/?api=1&query=${lead.lat},${lead.lng}`} target="_blank" rel="noreferrer" className="shrink-0 text-[13px] font-semibold text-brand">View</a> : null}
      </div>
      {local ? <LiveOnly what="Changing it" href={`/leads/${lead.id}#position`} /> : mode === "map" ? (
        <div className="flex flex-col gap-2">
          <MapPicker center={spot} radius={12} onChange={setSpot} />
          <input className="input text-[14px]" value={paste} onChange={(e) => onPaste(e.target.value)} placeholder="…or paste a Google Maps link / coordinates" aria-label="Map link or coordinates" />
          {reading === "busy" ? <span className="text-[12px] text-muted">Reading the link…</span>
            : reading === "ok" && paste ? <span className="text-[12px] font-semibold text-brand">Found it — the pin is on the map. Check it, then save.</span>
            : reading === "approx" && paste ? <span className="text-[12px] font-semibold text-[#7A4300]">Found by the place&apos;s name on the open map, so it may be a little off. Drag the pin onto the building if needed, then save.</span> : null}
          <div className="flex gap-2">
            <button onClick={() => setMode(null)} className="btn btn-ghost min-h-11 flex-1">Cancel</button>
            <button disabled={!spot || !!busy} onClick={() => { setBusy("map"); save({ lat: spot![0], lng: spot![1] }, "map"); }} className="btn btn-primary min-h-11 flex-1">{busy === "map" ? "Saving…" : "Save this spot"}</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button onClick={here} disabled={!!busy} className="btn btn-ghost min-h-10 flex-1 gap-1.5 text-[13px]"><Icon name="locate" size={15} />{busy === "here" ? "Getting location…" : "I'm here, pin it"}</button>
          <button onClick={() => { setMode("map"); setMsg(""); }} disabled={!!busy} className="btn btn-ghost min-h-10 flex-1 gap-1.5 text-[13px]"><Icon name="pin" size={15} />Set on map</button>
          {has && lead.geo !== "site" && lead.geo !== "map" ? <button onClick={clear} disabled={!!busy} className="w-full text-left text-[12px] font-semibold text-muted underline">Wrong place? Take it off the map</button> : null}
        </div>
      )}
      {msg ? <p className="whitespace-pre-line text-[12px] text-soft">{msg}</p> : null}
    </div>
  );
}

/** In the saved copy: open the live page for something only the server can do, or say it waits for a connection. */
function LiveOnly({ what, href }: { what: string; href: string }) {
  const s = useSync();
  return s.online
    ? <a href={liveHref(href)} className="self-start text-[13px] font-semibold text-brand">{what} — open live</a>
    : <span className="text-[12px] text-muted">{what} needs a connection.</span>;
}
