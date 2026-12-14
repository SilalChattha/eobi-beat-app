import "server-only";
/**
 * A position from a shared map link. Full Google Maps links carry it (@31.51,74.34 or !3d…!4d…); short links
 * (maps.app.goo.gl/…, as the share button gives) only redirect to one, so they're followed, a hop at a time,
 * and only ever to Google Maps addresses.
 */
import { parseLocation } from "./olc";

const OK_HOST = /^(?:maps\.app\.goo\.gl|goo\.gl|g\.co|(?:www\.|maps\.)?google\.[a-z.]{2,8}|consent\.google\.[a-z.]{2,8})$/i;
export const isShortLink = (s: string) => /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)\//i.test(s.trim());

function fromText(t: string): { lat: number; lng: number } | null {
  const c = parseLocation(t);
  if (c) return { lat: c[0], lng: c[1] };
  // inside a page: the map's centre in its own links or data
  const m = t.match(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/) ?? t.match(/@(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,}),\d/)
    ?? t.match(/center=(-?\d{1,2}\.\d{3,})(?:%2C|,)(-?\d{1,3}\.\d{3,})/) ?? t.match(/\[null,null,(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})\]/);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

export async function positionFromLink(link: string): Promise<{ lat: number; lng: number } | null> {
  const direct = fromText(link.trim());
  if (direct) return direct;
  if (process.env.GEOCODER === "fake") {
    // tests only (no network here): a short link stands for a spot near Gulberg
    const m = /goo\.gl\/([A-Za-z0-9]+)/.exec(link);
    if (!m || /^NOPE/.test(m[1])) return null;
    let h = 0; for (const ch of m[1]) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return { lat: 31.50 + (h % 1000) / 40000, lng: 74.33 + ((h >> 10) % 1000) / 40000 };
  }
  let url = link.trim();
  for (let hop = 0; hop < 8; hop++) {
    let u: URL;
    try { u = new URL(url); } catch { return null; }
    if (!/^https?:$/.test(u.protocol) || !OK_HOST.test(u.hostname)) return null;
    const res = await fetch(u, {
      redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Mobile Safari/537.36", "Accept-Language": "en" },
    });
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) {
      const to = new URL(next, u).toString();
      const p = fromText(to) ?? fromText(new URL(to).searchParams.get("continue") ?? "");
      if (p) return p;
      url = new URL(to).searchParams.get("continue") ?? to; // a consent page passes the real address along
      continue;
    }
    if (!res.ok) return null;
    return fromText((await res.text()).slice(0, 600_000));
  }
  return null;
}
