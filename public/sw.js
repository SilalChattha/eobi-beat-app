// Beat App service worker.
//
// 1. Keeps the app's files, and the "saved copy" app (/local), on the phone so it opens with no signal.
// 2. Pages: try the server, but if it hasn't answered in SLOW_MS (or there's no connection) open the same
//    screen from the phone's copy instead (/local?u=<page>). After that, stay on saved copies for a minute
//    rather than make every tap wait, and check quietly whether the connection is good again.
// 3. Changes saved on the phone: on Android, sent by the service worker even after the app is closed
//    (Background Sync); otherwise the app sends them itself.
const VERSION = "beat-v3";
const SHELL = ["/offline", "/manifest.webmanifest", "/icons/icon-192.png", "/eobi-logo.png", "/favicon.ico"];
const LOCAL = "/local";
const SLOW_MS = 3000;
let slowUntil = 0;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => cacheLocal().catch(() => {})).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("message", (e) => {
  if (e.data?.type === "refresh-local") e.waitUntil(cacheLocal().catch(() => {}));
});

/** Save /local and the scripts and styles it needs. Only while signed in (otherwise it's the sign-in page). */
async function cacheLocal() {
  const res = await fetch(LOCAL, { credentials: "same-origin", cache: "no-store" });
  if (!res.ok || res.redirected || new URL(res.url).pathname !== LOCAL) return;
  const html = await res.clone().text();
  const cache = await caches.open(VERSION);
  await cache.put(LOCAL, res);
  const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&")))];
  await Promise.all(assets.map((a) => cache.match(a).then((hit) => hit || fetch(a).then((r) => (r.ok ? cache.put(a, r) : undefined)).catch(() => {}))));
}

/* ------------------------------------------------------------ the phone's copy (IndexedDB, read-only here) */

function idb() {
  return new Promise((resolve) => {
    const req = indexedDB.open("beat-local");
    // never create it here (the app creates it with its tables)
    req.onupgradeneeded = () => { req.transaction.abort(); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}
const idbReq = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

let readyAt = 0, ready = false;
/** Is there a saved copy on this phone to open screens from? */
async function localReady() {
  if (Date.now() - readyAt < 20000) return ready;
  readyAt = Date.now();
  try {
    const db = await idb();
    if (!db || !db.objectStoreNames.contains("meta")) { ready = false; return false; }
    const cur = await idbReq(db.transaction("meta").objectStore("meta").get("cursor"));
    db.close();
    ready = !!cur;
  } catch { ready = false; }
  return ready;
}

/** Pages the saved copy can show (keep in step with localSupports in components/local/LocalApp.tsx). */
function localPath(url) {
  const p = url.pathname;
  return p === "/" || p === "/leads" || p === "/leads/new" || /^\/leads\/-?\d+$/.test(p) || p === "/directory" || p === "/notices/new" || p === "/view" || p === "/activity" || p === "/near";
}
const toLocal = (url) => Response.redirect(new URL(`${LOCAL}?u=${encodeURIComponent(url.pathname + url.search)}`, self.location.origin).toString(), 302);

/** Race the network against the clock: { res } if it answered in time, { slow: true } if not, { failed: true } if it failed. */
function race(req, ms) {
  const net = fetch(req);
  return Promise.race([
    net.then((res) => ({ res, net }), () => ({ failed: true, net })),
    new Promise((r) => setTimeout(() => r({ slow: true, net }), ms)),
  ]);
}

/** After falling back for slowness, check quietly whether the connection is good again. */
let checking = false;
async function recheck() {
  if (checking) return;
  checking = true;
  try {
    const t0 = Date.now();
    const r = await fetch(`/api/ping?_=${t0}`, { cache: "no-store" });
    if (r.status === 204 && Date.now() - t0 < 1500) slowUntil = 0;
  } catch { /* still offline */ }
  checking = false;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) {
    // Google Fonts: cache-first
    if (/fonts\.(googleapis|gstatic)\.com/.test(url.host)) {
      e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); return res; })));
    }
    return;
  }
  if (url.pathname.startsWith("/api/")) return; // always live
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || url.pathname === "/eobi-logo.png") {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); } return res; })));
    return;
  }
  if (url.pathname === LOCAL) {
    // the saved-copy app: straight from the phone; refreshed in the background when there's a connection
    e.respondWith(caches.match(LOCAL).then((hit) => {
      const fresh = cacheLocal().catch(() => {});
      return hit || fresh.then(() => caches.match(LOCAL)).then((h) => h || fetch(req));
    }));
    return;
  }

  const rsc = req.headers.get("RSC") === "1" || url.searchParams.has("_rsc");
  if (rsc && localPath(url)) {
    // in-app navigation: if the server is slow or unreachable, fail fast so the app loads the page
    // fully, which the navigation handler below then opens from the saved copy
    e.respondWith((async () => {
      if (slowUntil > Date.now() && (await localReady())) { recheck(); return Response.error(); }
      const r = await race(req, SLOW_MS);
      if (r.res) return r.res;
      if (await localReady()) { if (r.slow) slowUntil = Date.now() + 60000; return Response.error(); }
      return r.net.then((x) => x).catch(() => Response.error());
    })());
    return;
  }

  if (req.mode === "navigate") {
    e.respondWith((async () => {
      // "_live" = the person asked for the live app (or the saved copy saw a good connection): wait for it
      if (url.searchParams.has("_live")) {
        slowUntil = 0;
        try { return await fetch(req); } catch { if (localPath(url) && (await localReady())) return toLocal(url); return (await caches.match("/offline")) || Response.error(); }
      }
      const canLocal = localPath(url) && (await localReady());
      if (canLocal && slowUntil > Date.now()) { recheck(); return toLocal(url); }
      const r = await race(req, canLocal ? SLOW_MS : 15000);
      if (r.res) {
        if (r.res.ok && !r.res.redirected) { const copy = r.res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
        return r.res;
      }
      if (canLocal) { if (r.slow) slowUntil = Date.now() + 60000; return toLocal(url); }
      if (r.slow) { try { return await r.net; } catch { /* fall through */ } }
      return (await caches.match(req)) || (await caches.match("/offline")) || Response.error();
    })());
  }
});

/* ------------------------------------------------------------ Background Sync */

self.addEventListener("sync", (e) => {
  if (e.tag === "beat-sync") e.waitUntil(backgroundPush());
});

/** Send changes waiting on the phone. If the app is open it does this itself (it also updates its copy). */
async function backgroundPush() {
  const wins = await self.clients.matchAll({ type: "window" });
  if (wins.some((w) => w.visibilityState === "visible")) { wins.forEach((w) => w.postMessage({ type: "sync-now" })); return; }
  const db = await idb();
  if (!db || !db.objectStoreNames.contains("ops")) return;
  const all = await idbReq(db.transaction("ops").objectStore("ops").index("seq").getAll());
  const ops = all.filter((o) => o.status === "waiting").slice(0, 50);
  if (!ops.length) { db.close(); return; }
  const temp = (await idbReq(db.transaction("meta").objectStore("meta").get("temp"))) || {};
  const res = await fetch("/api/sync/push", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
    body: JSON.stringify({ ops: ops.map(({ id, kind, at, data }) => ({ id, kind, at, data })), temp }) });
  if (!res.ok) { db.close(); throw new Error("push failed"); } // the browser retries later
  const { results } = await res.json();
  const tx = db.transaction(["ops", "meta"], "readwrite");
  const store = tx.objectStore("ops");
  for (const r of results) {
    const op = ops.find((o) => o.id === r.id);
    if (!op) continue;
    if (r.ok) {
      store.delete(r.id);
      if (op.kind === "createLead" && r.result && r.result.leadId) temp[String(r.result.tempId)] = r.result.leadId;
    } else store.put({ ...op, status: "failed", error: r.error, tries: (op.tries || 0) + 1 });
  }
  tx.objectStore("meta").put(temp, "temp");
  await new Promise((r) => { tx.oncomplete = r; tx.onerror = r; });
  db.close();
  wins.forEach((w) => w.postMessage({ type: "beat-synced" }));
  if (ops.length === 50) return backgroundPush();
}
