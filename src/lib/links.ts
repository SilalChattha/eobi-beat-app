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
function fromUrl(u: string): { lat: number; lng: number } | null {
  const c = parseLocation(u);
  return c ? ok(c[0], c[1]) : null;
}

/**
 * A position inside a Google Maps page: its preview image ("staticmap?center=31.51%2C74.34" / "markers=…"),
 * the map's starting view (APP_INITIALIZATION_STATE=[[[altitude, lng, lat], …), or a place's own data.
 */
export function fromPage(html: string): { lat: number; lng: number } | null {
  const tries: [RegExp, (m: RegExpMatchArray) => { lat: number; lng: number } | null][] = [
    [/staticmap\?[^"'\s]*?(?:markers|center)=(-?\d{1,2}\.\d{3,})(?:%2C|,)(-?\d{1,3}\.\d{3,})/, (m) => ok(+m[1], +m[2])],
    [/APP_INITIALIZATION_STATE=\[\[\[-?[\d.e+]+,(-?\d{1,3}\.\d{3,}),(-?\d{1,2}\.\d{3,})\]/, (m) => ok(+m[2], +m[1])],
    [/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/, (m) => ok(+m[1], +m[2])],
    [/\[null,null,(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})\]/, (m) => ok(+m[1], +m[2])],
    [/\/@(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,}),\d/, (m) => ok(+m[1], +m[2])],
  ];
  for (const [re, f] of tries) { const m = html.match(re); const p = m && f(m); if (p) return p; }
  return null;
}

/** Where a link went, for the message when nothing was found ("maps.app.goo.gl 302 → www.google.com 200"). */
export let lastTrail = "";

export async function positionFromLink(link: string): Promise<{ lat: number; lng: number } | null> {
  const direct = fromUrl(link.trim());
  if (direct) return direct;
  if (process.env.GEOCODER === "fake") {
    // tests only (no network here): a short link stands for a spot near Gulberg
    const m = /goo\.gl\/([A-Za-z0-9]+)/.exec(link);
    if (!m || /^NOPE/.test(m[1])) return null;
    let h = 0; for (const ch of m[1]) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return { lat: 31.50 + (h % 1000) / 40000, lng: 74.33 + ((h >> 10) % 1000) / 40000 };
  }
  const trail: string[] = [];
  let url = link.trim();
  try {
    for (let hop = 0; hop < 8; hop++) {
      let u: URL;
      try { u = new URL(url); } catch { break; }
      if (!/^https?:$/.test(u.protocol) || !OK_HOST.test(u.hostname)) { trail.push(`${u.hostname} (not followed)`); break; }
      if (/google\./i.test(u.hostname) && !u.searchParams.has("hl")) u.searchParams.set("hl", "en");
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
        const p = fromUrl(to.toString()) ?? (cont ? fromUrl(cont) : null);
        if (p) return p;
        url = cont || to.toString(); // a consent page passes the real address along
        continue;
      }
      if (!res.ok) break;
      const p = fromPage((await res.text()).slice(0, 3_000_000));
      if (p) return p;
      trail.push("no position in the page");
      break;
    }
  } catch (e) { trail.push((e as Error).name === "TimeoutError" ? "timed out" : "couldn't connect"); }
  finally { lastTrail = trail.join(" → "); }
  return null;
}
