"use client";
/**
 * Keeps the phone's copy in step with the server, and gets changes made on the phone to the server.
 *
 * A sync only starts once a tiny request (/api/ping) actually gets through, so "one bar of signal that
 * carries nothing" counts as offline. Then: changes on the phone go up first (in the order they were made),
 * then what changed on the server comes down, then any directory not yet on the phone.
 */
import { clearLocal, getMeta, localDb, setMeta, type LActivity, type LLead, type LNotice, type LOp } from "./db";
import { getSync, localChanged, setSync } from "./status";

const PING_TIMEOUT = 5000, SLOW_MS = 2500;
const PAGE = 4000; // directory rows per request

async function fetchT(url: string, init: RequestInit = {}, ms = 30000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { ...init, signal: ac.signal, cache: "no-store", credentials: "same-origin" }); }
  finally { clearTimeout(t); }
}

/** Does a request really get through, and how fast? */
export async function probe(): Promise<{ online: boolean; slow: boolean }> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { online: false, slow: false };
  const t0 = performance.now();
  try {
    const r = await fetchT(`/api/ping?_=${Date.now()}`, {}, PING_TIMEOUT);
    const ms = performance.now() - t0;
    return { online: r.status === 204 || r.ok, slow: ms > SLOW_MS };
  } catch { return { online: false, slow: false }; }
}

/* ------------------------------------------------------------------ push */

async function pendingOps(): Promise<LOp[]> {
  const db = await localDb();
  return (await db.getAllFromIndex("ops", "seq")).filter((o) => o.status === "waiting");
}

/** Point queued changes and phone records at the real id of a business that was created offline. */
async function remapTemp(tempId: number, realId: number) {
  const db = await localDb();
  const fix = (v: unknown) => (Number(v) === tempId ? realId : v);
  const fixKeys = (m: unknown) => (m && typeof m === "object" ? Object.fromEntries(Object.entries(m as Record<string, unknown>).map(([k, v]) => [String(fix(k)), v])) : m);
  for (const op of await db.getAll("ops")) {
    const d = { ...op.data };
    if ("leadId" in d) d.leadId = fix(d.leadId);
    if (Array.isArray(d.leadIds)) d.leadIds = d.leadIds.map(fix);
    for (const k of ["overrides", "refs", "reserved"]) if (d[k]) d[k] = fixKeys(d[k]);
    await db.put("ops", { ...op, data: d, leadId: op.leadId === tempId ? realId : op.leadId });
  }
  for (const n of await db.getAllFromIndex("notices", "leadId", tempId)) await db.put("notices", { ...n, leadId: realId });
  for (const a of await db.getAllFromIndex("activities", "leadId", tempId)) await db.put("activities", { ...a, leadId: realId });
}

/** Send waiting changes. Returns false if the connection dropped (try again later). */
async function pushOps(): Promise<boolean> {
  for (;;) {
    const ops = (await pendingOps()).slice(0, 50);
    if (!ops.length) return true;
    const meta = await getMeta();
    let res: Response;
    try {
      res = await fetchT("/api/sync/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ops: ops.map(({ id, kind, at, data }) => ({ id, kind, at, data })), temp: meta.temp }) }, 60000);
    } catch { return false; }
    if (res.status === 401) { setSync({ signedOut: true }); return false; }
    if (!res.ok) return false;
    const { results } = (await res.json()) as { results: { id: string; ok: boolean; result?: Record<string, unknown>; error?: string }[] };
    const db = await localDb();
    const temp = { ...meta.temp };
    for (const r of results) {
      const op = ops.find((o) => o.id === r.id);
      if (!op) continue;
      if (r.ok) {
        await db.delete("ops", r.id);
        if (op.kind === "createLead" && r.result?.leadId) {
          temp[String(r.result.tempId)] = Number(r.result.leadId);
          await remapTemp(Number(r.result.tempId), Number(r.result.leadId));
        }
        window.dispatchEvent(new CustomEvent("beat-op-done", { detail: { id: r.id, result: r.result } }));
      } else {
        await db.put("ops", { ...op, status: "failed", error: r.error, tries: op.tries + 1 });
        window.dispatchEvent(new CustomEvent("beat-op-done", { detail: { id: r.id, error: r.error } }));
      }
    }
    await setMeta({ temp });
    await countOps();
    if (results.length < ops.length) return false;
  }
}

export async function countOps() {
  const db = await localDb();
  const all = await db.getAll("ops");
  setSync({ waiting: all.filter((o) => o.status === "waiting").length, failed: all.filter((o) => o.status === "failed").length });
}

/* ------------------------------------------------------------------ pull */

type PullBody = {
  cursor: { t: string; a: number }; full: boolean; counts: { leads: number; notices: number };
  leads: LLead[]; notices: LNotice[]; activities: LActivity[];
  me: NonNullable<Awaited<ReturnType<typeof getMeta>>["me"]>;
  campaigns: unknown[]; beats: unknown[]; offices: unknown[]; team: unknown[]; held: unknown[]; directories: unknown[];
};

async function pull(full: boolean): Promise<boolean> {
  const meta = await getMeta();
  const c = full ? null : meta.cursor;
  let res: Response;
  try { res = await fetchT(c ? `/api/sync/pull?t=${encodeURIComponent(c.t)}&a=${c.a}` : "/api/sync/pull", {}, full || !c ? 120000 : 45000); }
  catch { return false; }
  if (res.status === 401) { setSync({ signedOut: true }); return false; }
  if (!res.ok) return false;
  const b = (await res.json()) as PullBody;
  // a different officer signed in on this phone: start clean
  if (meta.userId && meta.userId !== b.me.id) { await clearLocal(); return pull(true); }

  const db = await localDb();
  const waiting = new Set((await db.getAll("ops")).map((o) => o.id));
  const tx = db.transaction(["leads", "notices", "activities", "campaigns", "beats", "offices", "team"], "readwrite");
  if (!c) {
    // full copy: replace, but keep records of changes still waiting to be sent
    for (const s of ["leads", "notices", "activities"] as const) {
      const store = tx.objectStore(s);
      for (const r of await store.getAll()) if (!(r.op && waiting.has(r.op))) await store.delete(r.id);
    }
  }
  for (const l of b.leads) void tx.objectStore("leads").put(l);
  for (const n of b.notices) void tx.objectStore("notices").put(n);
  for (const a of b.activities) void tx.objectStore("activities").put(a);
  for (const s of ["campaigns", "beats", "offices", "team"] as const) {
    const store = tx.objectStore(s);
    await store.clear();
    for (const r of (b as unknown as Record<string, { id: number }[]>)[s]) void store.put(r as never);
  }
  // records made on the phone whose change has now reached the server: the server's copy replaces them
  for (const s of ["leads", "notices", "activities"] as const) {
    const store = tx.objectStore(s);
    let cur = await store.openCursor(IDBKeyRange.upperBound(0, true));
    while (cur) { if (!(cur.value.op && waiting.has(cur.value.op))) await cur.delete(); cur = await cur.continue(); }
  }
  await tx.done;
  await setMeta({ cursor: b.cursor, me: b.me, userId: b.me.id, held: b.held as never, directories: b.directories as never, lastSync: new Date().toISOString() });

  // missed something (e.g. a deletion)? counts tell; fetch a full copy once
  if (c) {
    const [nl, nn] = await Promise.all([countPositive("leads"), countPositive("notices")]);
    if (nl !== b.counts.leads || nn !== b.counts.notices) return pull(true);
  }
  return true;
}

async function countPositive(store: "leads" | "notices") {
  const db = await localDb();
  return db.count(store, IDBKeyRange.lowerBound(0, true));
}

/* ------------------------------------------------------------------ directory */

/**
 * The EOBI directory (our regions): the first time everything, then only what changed since the last change
 * downloaded. Rows that left our regions or were removed come as [id, null…] and are dropped.
 */
async function syncDirectories(): Promise<boolean> {
  const meta = await getMeta();
  const db = await localDb();
  const done = { ...meta.dirDone }, after = { ...meta.dirAfter };
  // rows from the old uploaded region directories (any other id) are dropped
  for (const idStr of Object.keys({ ...done, ...after })) {
    const id = Number(idStr);
    if (id === 1) continue;
    const tx = db.transaction("dir", "readwrite");
    let cur = await tx.store.index("imp").openCursor(IDBKeyRange.only(id));
    while (cur) { await cur.delete(); cur = await cur.continue(); }
    await tx.done;
    delete done[id]; delete after[id];
  }
  await setMeta({ dirDone: done, dirAfter: after });
  const d = meta.directories.find((x) => x.id === 1);
  if (!d) { setSync({ progress: "" }); return true; }
  let last = after[1] ?? 0;
  if (last >= d.seq) { setSync({ progress: "" }); return true; }
  const fresh = last === 0;
  let got = await db.countFromIndex("dir", "imp", 1);
  for (;;) {
    setSync({ progress: fresh ? `EOBI directory ${got.toLocaleString()} of ${d.total.toLocaleString()}` : "Updating the EOBI directory" });
    let res: Response;
    try { res = await fetchT(`/api/sync/directory?after=${last}&limit=${PAGE}`, {}, 60000); } catch { setSync({ progress: "" }); return false; }
    if (!res.ok) { setSync({ progress: "" }); return false; }
    const { rows } = (await res.json()) as { rows: (string | number | null)[][] };
    const tx = db.transaction("dir", "readwrite");
    for (const r of rows) {
      if (r[1] === null) void tx.store.delete(Number(r[0]));
      else void tx.store.put({ id: Number(r[0]), imp: 1, r: [Number(r[0]), String(r[1]), String(r[2] ?? ""), String(r[3] ?? ""), String(r[4] ?? ""), String(r[5] ?? ""),
        r[6] == null ? null : Number(r[6]), Number(r[7]), String(r[8] ?? ""), String(r[9] ?? "")] });
    }
    await tx.done;
    if (rows.length) last = Math.max(last, Number(rows[rows.length - 1][7]));
    if (rows.length < PAGE) last = Math.max(last, d.seq);
    got = await db.countFromIndex("dir", "imp", 1);
    after[1] = last; done[1] = got;
    await setMeta({ dirAfter: after, dirDone: done });
    if (rows.length < PAGE) break;
  }
  setSync({ progress: "" });
  return true;
}

/* ------------------------------------------------------------------ the loop */

let running: Promise<void> | null = null;
let again = false;

/** Sync now (or as soon as the current sync finishes). */
export function syncNow(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do {
        again = false;
        const p = await probe();
        setSync({ online: p.online, slow: p.slow, ...(p.online && !p.slow ? { fastAt: Date.now() } : {}) });
        if (!p.online) break;
        setSync({ syncing: true });
        const meta = await getMeta();
        if (!meta.cursor) setSync({ progress: "Saving your beats to this phone…" });
        const pushed = await pushOps();
        const pulled = await pull(!meta.cursor);
        if (pulled) await syncDirectories();
        setSync({ lastSync: (await getMeta()).lastSync, ready: !!(await getMeta()).cursor, progress: "" });
        localChanged();
        if (pulled) prepareOffline();
        if (!pushed || !pulled) break;
      } while (again);
    } finally {
      await countOps();
      setSync({ syncing: false, progress: "" });
      running = null;
    }
  })();
  return running;
}

let prepared = false;
/** Once per visit, with a working connection: make sure the saved-copy app and the PDF maker are on the phone. */
function prepareOffline() {
  if (prepared) return;
  prepared = true;
  navigator.serviceWorker?.ready.then((r) => r.active?.postMessage({ type: "refresh-local" })).catch(() => {});
  void import("./letters").then((m) => m.warmPdf()).catch(() => {});
}

let soon: ReturnType<typeof setTimeout> | null = null;
/** After a change is saved on the phone: sync shortly (changes made together go in one request). */
export function syncSoon(ms = 300) {
  if (soon) clearTimeout(soon);
  soon = setTimeout(() => { soon = null; void syncNow(); }, ms);
  // on Android, the service worker can send it even if the app is closed first
  navigator.serviceWorker?.ready.then((r) => (r as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } }).sync?.register("beat-sync")).catch(() => {});
}

let started = false;
/** Start keeping the copy fresh: now, when the connection comes back, when the app is opened, every minute. */
export function startSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  setSync({ online: navigator.onLine });
  void (async () => {
    const m = await getMeta();
    setSync({ ready: !!m.cursor, lastSync: m.lastSync });
    await countOps();
  })();
  // check the connection soon after opening (sooner on the saved-copy screens, where the status bar shows it)
  setTimeout(() => void syncNow(), location.pathname === "/local" ? 200 : 1200);
  window.addEventListener("online", () => void syncNow());
  window.addEventListener("offline", () => setSync({ online: false }));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void syncNow(); });
  setInterval(() => { if (document.visibilityState === "visible" && !getSync().syncing) void syncNow(); }, 60_000);
  navigator.serviceWorker?.addEventListener("message", (e) => {
    if (e.data?.type === "beat-synced") { void countOps(); localChanged(); }
    if (e.data?.type === "sync-now") void syncNow();
  });
}

/** Sign-out: forget the copy and anything not yet sent (after warning about it). */
export async function forgetLocal() {
  await clearLocal();
  setSync({ ready: false, waiting: 0, failed: 0, lastSync: null });
}
