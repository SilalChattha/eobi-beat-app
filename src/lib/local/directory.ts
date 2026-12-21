"use client";
/**
 * Registration check on the phone: the same search and scoring as the server (lib/directory.ts), over the copy
 * of the EOBI directory (our regions) saved on this phone. Instant, and works with no signal.
 */
import { getMeta, localDb, type LDirRow } from "./db";
import { addrOverlap, MATCH, nameKey, POSSIBLE, score, searchWords } from "@/lib/namematch";

export type DirMatch = {
  id: number; name: string; mainCode: string; subCode: string; address: string; city: string; ips: number | null;
  score: number; addr: number; verdict: "match" | "possible" | "weak"; region: string; status?: string;
};
export type DirResult = { matches: DirMatch[]; searched: boolean; updated: string | null; local?: boolean };

let cache: { version: string; rows: LDirRow[]; keys: string[]; updated: string | null } | null = null;

/** A copy of the EOBI directory (our regions) is on the phone, possibly a little behind. */
export async function directoryOnPhone() {
  try { const m = await getMeta(); return (m.dirDone[1] ?? 0) > 0; } catch { return false; }
}

async function load() {
  const m = await getMeta();
  const version = `${m.dirAfter[1] ?? 0}:${m.dirDone[1] ?? 0}`;
  if (cache?.version === version) return cache;
  const db = await localDb();
  const rows = (await db.getAllFromIndex("dir", "imp", 1)).map((x) => x.r);
  cache = { version, rows, keys: rows.map((r) => nameKey(r[1])), updated: m.directories[0]?.createdAt ?? null };
  return cache;
}

export async function checkLocal(name: string, address = "", limit = 8): Promise<DirResult> {
  const c = await load();
  if (!c.rows.length || !name.trim()) return { matches: [], searched: c.rows.length > 0, updated: c.updated, local: true };
  const q = name.trim();
  const code = q.replace(/\s+/g, "");
  const isCode = /^\d{3,}[-/]?\d*$/.test(code);
  let hits: number[] = [];
  if (isCode) {
    const [m0, s0] = code.split(/[-/]/);
    c.rows.forEach((r, i) => { if (s0 ? r[2] === m0 && r[3] === s0 : r[2] === m0 || r[2].startsWith(m0) || r[3] === m0) hits.push(i); });
  } else {
    const words = searchWords(q);
    const keys = (words.length ? words : [nameKey(q)]).filter(Boolean).map((w) => w.slice(0, Math.max(3, w.length - 1)));
    if (!keys.length) return { matches: [], searched: true, updated: c.updated, local: true };
    c.keys.forEach((k, i) => { if (keys.some((w) => k.includes(w))) hits.push(i); });
  }
  hits = hits.slice(0, 500);
  const scored = hits.map((i) => {
    const r = c.rows[i];
    const s = isCode ? 1 : score(q, r[1]);
    const a = address ? addrOverlap(address, `${r[4]} ${r[5]}`) : 0;
    return { id: r[0], name: r[1], mainCode: r[2], subCode: r[3], address: r[4], city: r[5], ips: r[6], score: s, addr: a, region: r[8] ?? "", status: r[9] ?? "",
      verdict: (s >= MATCH || (s >= 0.75 && a >= 0.5) ? "match" : s >= POSSIBLE ? "possible" : "weak") as DirMatch["verdict"] };
  }).filter((r) => r.score >= 0.3).sort((a, b) => b.score - a.score || b.addr - a.addr);
  return { matches: scored.slice(0, limit), searched: true, updated: c.updated, local: true };
}

/**
 * Check a name anywhere: on the server when there's a connection (every region), otherwise on the phone's
 * copy (our regions only).
 */
export async function checkDirectoryAnywhere(name: string, address = "", limit = 8): Promise<DirResult> {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (!offline) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 6000);
      const r = await fetch(`/api/directory/check?q=${encodeURIComponent(name)}&addr=${encodeURIComponent(address)}`, { cache: "no-store", signal: ctl.signal });
      clearTimeout(t);
      if (r.ok) return await r.json();
    } catch { /* weak signal: the phone's copy */ }
  }
  if (await directoryOnPhone()) return checkLocal(name, address, limit);
  throw new Error("Couldn't check the directory.");
}
