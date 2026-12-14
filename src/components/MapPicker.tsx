"use client";
import { useEffect, useRef, useState } from "react";

import "leaflet/dist/leaflet.css";

type L = any; // eslint-disable-line @typescript-eslint/no-explicit-any
declare global { interface Window { L?: L } }

/** Leaflet (OpenStreetMap), bundled with the app and loaded only on this screen. */
export async function loadLeaflet(): Promise<L> {
  if (window.L) return window.L;
  const mod = await import("leaflet");
  window.L = (mod as { default?: L }).default ?? mod;
  return window.L;
}

export { parseLocation } from "@/lib/olc";

/** Tap the map to drop the search centre; the circle shows the radius. */
export function MapPicker({ center, radius, onChange, circles = [] }: {
  center: [number, number] | null; radius: number; onChange: (c: [number, number]) => void;
  circles?: { center: [number, number]; radius: number }[];
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L>(null);
  const pin = useRef<L>(null);
  const ring = useRef<L>(null);
  const [failed, setFailed] = useState(false);
  const cb = useRef(onChange);
  cb.current = onChange;

  useEffect(() => {
    let dead = false;
    loadLeaflet().then((Lf) => {
      if (dead || !box.current || map.current) return;
      const m = Lf.map(box.current, { zoomControl: true }).setView(center ?? [31.515, 74.345], center ? 15 : 13);
      Lf.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(m);
      // earlier searches, faint, so new ones can fill the gaps
      circles.forEach((c) => Lf.circle(c.center, { radius: c.radius, color: "#8A938C", weight: 1, fillOpacity: 0.06, dashArray: "4 4" }).addTo(m));
      m.on("click", (e: { latlng: { lat: number; lng: number } }) => cb.current([+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)]));
      map.current = m;
      setTimeout(() => m.invalidateSize(), 50);
    }).catch(() => setFailed(true));
    return () => { dead = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const Lf = window.L, m = map.current;
    if (!Lf || !m || !center) return;
    if (!pin.current) {
      // a drawn pin (Leaflet's image pins don't survive bundling)
      const icon = Lf.divIcon({ className: "", iconSize: [26, 26], iconAnchor: [13, 26],
        html: '<svg width="26" height="26" viewBox="0 0 24 24" fill="#0E5A3C" stroke="white" stroke-width="1.5"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5" fill="white"/></svg>' });
      pin.current = Lf.marker(center, { draggable: true, icon }).addTo(m);
      pin.current.on("dragend", () => { const p = pin.current.getLatLng(); cb.current([+p.lat.toFixed(6), +p.lng.toFixed(6)]); });
      ring.current = Lf.circle(center, { radius, color: "#0E5A3C", weight: 2, fillOpacity: 0.12 }).addTo(m);
    } else { pin.current.setLatLng(center); ring.current.setLatLng(center); }
    ring.current.setRadius(radius);
    if (!m.getBounds().contains(center)) m.setView(center, 15);
  }, [center, radius]);

  if (failed) return <div className="flex h-64 items-center justify-center rounded-xl bg-paper p-4 text-center text-[13px] text-muted">The map couldn't load. Paste a Google Maps link or coordinates below instead.</div>;
  return <div ref={box} className="h-72 w-full overflow-hidden rounded-xl border border-line lg:h-96" style={{ zIndex: 0 }} />;
}
