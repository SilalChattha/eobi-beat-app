/**
 * Google map codes (Open Location Code / "plus codes"), e.g. "G8FX+469, Lahore" or "8J3PG8FX+469".
 * A code is a position, so a business whose address carries one can be placed exactly, with no lookup.
 * Short codes (4 characters before the "+") are completed from the city they're in.
 */
const A = "23456789CFGHJMPQRVWX";
const PAIR = [20, 1, 0.05, 0.0025, 0.000125];

export function encode(lat: number, lng: number, len = 10): string {
  let la = Math.min(Math.max(lat, -90), 90 - 1e-10) + 90, lo = ((((lng + 180) % 360) + 360) % 360);
  let out = "";
  for (let i = 0; i < Math.min(len, 10) / 2; i++) {
    const r = PAIR[i];
    const a = Math.floor(la / r + 1e-9), b = Math.floor(lo / r + 1e-9);
    la -= a * r; lo -= b * r;
    out += A[a] + A[b];
    if (out.length === 8) out += "+";
  }
  if (len > 10) {
    let rl = PAIR[4], rg = PAIR[4];
    for (let i = 10; i < len; i++) {
      rl /= 5; rg /= 4;
      const row = Math.floor(la / rl + 1e-9), col = Math.floor(lo / rg + 1e-9);
      la -= row * rl; lo -= col * rg;
      out += A[row * 4 + col];
    }
  }
  return out;
}

/** Centre of a full code ("8J3PG8FX+469"). */
export function decode(code: string): { lat: number; lng: number } | null {
  const c = code.toUpperCase().replace("+", "").replace(/0+$/, "");
  if (c.length < 8 || [...c].some((x) => !A.includes(x))) return null;
  let lat = -90, lng = -180, rl = 20, rg = 20;
  for (let i = 0; i < Math.min(c.length, 10); i += 2) {
    rl = rg = PAIR[i / 2];
    lat += A.indexOf(c[i]) * rl;
    lng += A.indexOf(c[i + 1] ?? "2") * rg;
  }
  for (let i = 10; i < c.length; i++) {
    rl /= 5; rg /= 4;
    const d = A.indexOf(c[i]);
    lat += Math.floor(d / 4) * rl; lng += (d % 4) * rg;
  }
  return { lat: lat + rl / 2, lng: lng + rg / 2 };
}

/** A short code completed from a nearby point (the city): the nearest place with that code. */
export function recover(short: string, ref: { lat: number; lng: number }): { lat: number; lng: number } | null {
  const s = short.toUpperCase();
  const plus = s.indexOf("+");
  if (plus === 8) return decode(s);
  if (plus < 2 || plus > 8 || plus % 2) return null;
  const pad = 8 - plus;
  const res = Math.pow(20, 2 - pad / 2);
  const p = decode(encode(ref.lat, ref.lng).replace("+", "").slice(0, pad) + s);
  if (!p) return null;
  const half = res / 2;
  if (ref.lat + half < p.lat && p.lat - res >= -90) p.lat -= res;
  else if (ref.lat - half > p.lat && p.lat + res <= 90) p.lat += res;
  if (ref.lng + half < p.lng) p.lng -= res;
  else if (ref.lng - half > p.lng) p.lng += res;
  return p;
}

const FULL = /\b([2-9C][2-9CFGHJMPQRV][2-9CFGHJMPQRVWX]{6}\+[2-9CFGHJMPQRVWX]{2,3})(?![A-Z0-9])/i;
const SHORT = /(?:^|[^A-Z0-9+])([2-9CFGHJMPQRVWX]{4,6}\+[2-9CFGHJMPQRVWX]{2,3})(?![A-Z0-9])/i;

/** The first map code in a piece of text, as a position (short codes completed from `ref`). */
export function codeIn(text: string, ref: { lat: number; lng: number }): { lat: number; lng: number } | null {
  if (!text || !text.includes("+")) return null;
  const f = text.match(FULL);
  if (f) return decode(f[1]);
  const m = text.match(SHORT);
  return m ? recover(m[1], ref) : null;
}

/** Rough centres of cities, to complete short codes and sanity-check lookups. */
export const CITIES: Record<string, { lat: number; lng: number }> = {
  lahore: { lat: 31.5204, lng: 74.3587 }, karachi: { lat: 24.8607, lng: 67.0011 }, islamabad: { lat: 33.6844, lng: 73.0479 },
  rawalpindi: { lat: 33.5651, lng: 73.0169 }, faisalabad: { lat: 31.4504, lng: 73.135 }, multan: { lat: 30.1575, lng: 71.5249 },
  peshawar: { lat: 34.0151, lng: 71.5249 }, quetta: { lat: 30.1798, lng: 66.975 }, hyderabad: { lat: 25.396, lng: 68.3578 },
  gujranwala: { lat: 32.1877, lng: 74.1945 }, sialkot: { lat: 32.4945, lng: 74.5229 }, sargodha: { lat: 32.0836, lng: 72.6711 },
  bahawalpur: { lat: 29.3956, lng: 71.6836 }, sukkur: { lat: 27.7052, lng: 68.8574 },
};
export const cityCentre = (city: string) => CITIES[city.trim().toLowerCase()] ?? CITIES.lahore;

/** Coordinates from "31.51, 74.35", a Google Maps link (…/@31.51,74.35,17z or …!3d31.51!4d74.35) or a plus-code-free URL. */
export function parseLocation(text: string): [number, number] | null {
  let t = text.trim();
  try { t = decodeURIComponent(t); } catch { /* a stray % */ }
  const m = t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || t.match(/@(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || t.match(/[?&](?:q|query|ll)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || t.match(/^(-?\d{1,2}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)$/);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null;
}

