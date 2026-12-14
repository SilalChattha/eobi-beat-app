import "server-only";
/**
 * A position from a shared map link. Full Google Maps links carry it (@31.51,74.34 or !3d…!4d…); short links
 * (maps.app.goo.gl/…, as the share button gives) only redirect to one, so they're followed, a hop at a time,
 * and only ever to Google Maps addresses.
 */
import { parseLocation } from "./olc";

const OK_HOST = /^(?:maps\.app\.goo\.gl|goo\.gl|g\.co|(?:www\.|maps\.)?google\.[a-z.]{2,8}|consent\.google\.[a-z.]{2,8})$/i;
export const isShortLink = (s: string) => /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)\//i.test(s.trim());

const ok = (lat: number, lng: number) => Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0) ? { lat, lng } : null;

/** A position in a link's address (@31.51,74.34 / !3d…!4d… / ?q=31.5,74.3). */
function fromUrl(u: string, near?: { lat: number; lng: number }): { lat: number; lng: number } | null {
  const c = parseLocation(u);
  const p = c ? ok(c[0], c[1]) : null;
  return p && (!near || kmBetween(p, near) < 80) ? p : null;
}

type Pt = { lat: number; lng: number };
const kmBetween = (a: Pt, b: Pt) => Math.hypot((a.lat - b.lat) * 111, (a.lng - b.lng) * 111 * Math.cos((a.lat * Math.PI) / 180));

/**
 * A position inside a Google Maps page. A page holds several: the place itself (its marker on the preview
 * image, or its own data [null,null,lat,lng]) and the map's starting view, which Google sets from where the
 * request comes from (a server in the US gets a US view). So the place's own comes first, and with `near`
 * only a position within 80 km of the office's city counts.
 */
export function fromPage(html: string, near?: Pt): Pt | null {
  const kinds: [RegExp, (m: RegExpMatchArray) => Pt | null][] = [
    [/staticmap\?[^"'\s]*?markers=(-?\d{1,2}\.\d{3,})(?:%2C|,)(-?\d{1,3}\.\d{3,})/g, (m) => ok(+m[1], +m[2])],
    [/\[null,null,(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})\]/g, (m) => ok(+m[1], +m[2])],
    [/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/g, (m) => ok(+m[1], +m[2])],
    [/\/@(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,}),\d/g, (m) => ok(+m[1], +m[2])],
    [/staticmap\?[^"'\s]*?center=(-?\d{1,2}\.\d{3,})(?:%2C|,)(-?\d{1,3}\.\d{3,})/g, (m) => ok(+m[1], +m[2])],
    [/APP_INITIALIZATION_STATE=\[\[\[-?[\d.e+]+,(-?\d{1,3}\.\d{3,}),(-?\d{1,2}\.\d{3,})\]/g, (m) => ok(+m[2], +m[1])],
  ];
  for (const [re, f] of kinds) {
    for (const m of html.matchAll(re)) {
      const p = f(m);
      if (p && (!near || kmBetween(p, near) < 80)) return p;
    }
  }
  return null;
}

/** Where a link went, for the message when nothing was found ("maps.app.goo.gl 302 → www.google.com 200"). */
export let lastTrail = "";
/** The place's name and address the link carried (?q=… or /maps/place/<name>/), for a lookup by name. */
export let lastQuery = "";
function queryOf(u: URL) {
  const q = u.searchParams.get("q") ?? u.searchParams.get("query") ?? "";
  if (q && !parseLocation(q)) return q;
  const m = /\/maps\/place\/([^/]+)/.exec(u.pathname);
  return m ? decodeURIComponent(m[1].replace(/\+/g, " ")) : "";
}

export async function positionFromLink(link: string, near?: { lat: number; lng: number }): Promise<{ lat: number; lng: number } | null> {
  const direct = fromUrl(link.trim(), near);
  if (direct) return direct;
  if (process.env.GEOCODER === "fake") {
    // tests only (no network here): a short link stands for a spot near Gulberg
    const m = /goo\.gl\/([A-Za-z0-9]+)/.exec(link);
    if (!m || /^NOPE/.test(m[1])) return null;
    let h = 0; for (const ch of m[1]) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return { lat: 31.50 + (h % 1000) / 40000, lng: 74.33 + ((h >> 10) % 1000) / 40000 };
  }
  const trail: string[] = [];
  lastQuery = "";
  let url = link.trim();
  try {
    for (let hop = 0; hop < 8; hop++) {
      let u: URL;
      try { u = new URL(url); } catch { break; }
      if (!/^https?:$/.test(u.protocol) || !OK_HOST.test(u.hostname)) { trail.push(`${u.hostname} (not followed)`); break; }
      if (/google\./i.test(u.hostname) && !u.searchParams.has("hl")) u.searchParams.set("hl", "en");
      lastQuery = queryOf(u) || lastQuery;
      const res = await fetch(u, {
        redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(9000),
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", "Accept-Language": "en-US,en;q=0.9", Accept: "text/html,*/*" },
      });
      trail.push(`${u.hostname}${u.pathname.slice(0, 18)} ${res.status}`);
      const next = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && next) {
        const to = new URL(next, u);
        if (/\/sorry\//.test(to.pathname)) { trail.push("Google asked for a robot check"); break; }
        const cont = to.searchParams.get("continue") ?? "";
        lastQuery = queryOf(to) || lastQuery;
        const p = fromUrl(to.toString(), near) ?? (cont ? fromUrl(cont, near) : null);
        if (p) return p;
        url = cont || to.toString(); // a consent page passes the real address along
        continue;
      }
      if (!res.ok) break;
      const html = (await res.text()).slice(0, 3_000_000);
      const p = fromPage(html, near);
      if (p) return p;
      trail.push(fromPage(html) ? "only a position far from your city in the page" : "no position in the page");
      break;
    }
  } catch (e) { trail.push((e as Error).name === "TimeoutError" ? "timed out" : "couldn't connect"); }
  finally { lastTrail = trail.join(" → "); }
  return null;
}
