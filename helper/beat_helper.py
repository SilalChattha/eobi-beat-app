"""
Beat App helper: runs Lead Finder searches (Google Maps) and live CBA checks for the Beat App.

Start it with start_helper.bat and leave the window open. It asks the app for work every few seconds:
  - a live CBA check an officer asked for (only when this PC can reach CBA, i.e. is on the EOBI network)
  - a Lead Finder search to start, resume, or finish its CBA step

Searches are pausable and resumable anywhere: after every step (each map tile searched, each business page
read, each CBA lookup) the helper sends its checkpoint and new results to the app, and the app's answer says
whether to carry on, pause or stop. If this PC is switched off mid-search, any connected helper carries on
from the last checkpoint.

  python beat_helper.py            run (asks for the app address and connection code the first time)
  python beat_helper.py --setup    enter a new address / connection code
  python beat_helper.py --show     show the browser window (to solve a Google robot check)
"""
import argparse
import json
import os
import re
import signal
import sys
import threading
import time
import traceback
from datetime import datetime

import requests

from leadfinder import cba as cbamod
from leadfinder import geo, sectors as sect, sizing
from leadfinder.maps import MODES, Blocked, MapsReader, Stopped

VERSION = "1.1"
ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
CONFIG = os.path.join(DATA, "helper.json")
PROFILE = os.path.join(DATA, "browser_profile")
PLACE_CACHE = os.path.join(DATA, "place_cache.json")
ALIASES = os.path.join(DATA, "aliases.json")
IDLE_WAIT = 15        # seconds between asking for work when there is none
REPORT_EVERY = 3      # at most one progress report per this many seconds (a checkpoint is always sent per map tile)

LOCAL = {"pause": False}  # Ctrl+C asks the running search to pause


def now():
    return datetime.now().strftime("%H:%M:%S")


def say(msg):
    print(f"{now()} {msg}", flush=True)


# ---------------------------------------------------------------------------------------------- app connection
class NotConnected(RuntimeError):
    pass


class App:
    def __init__(self, url, token):
        self.url, self.token = url.rstrip("/"), token
        self.s = requests.Session()
        self.s.headers.update({"Authorization": f"Bearer {token}", "User-Agent": f"BeatAppHelper/{VERSION}"})

    def post(self, path, body=None, tries=6):
        """POST JSON; waits and retries through network trouble (a checkpoint must not be lost)."""
        for attempt in range(tries):
            try:
                r = self.s.post(self.url + path, json=body or {}, timeout=(10, 90))
                if r.status_code == 401:
                    raise NotConnected(r.json().get("error") or "This helper isn't connected.")
                r.raise_for_status()
                return r.json()
            except NotConnected:
                raise
            except (requests.RequestException, ValueError) as e:
                if attempt == tries - 1:
                    raise
                wait = min(60, 5 * (attempt + 1))
                say(f"Can't reach the app ({type(e).__name__}); trying again in {wait} s ...")
                time.sleep(wait)


# ---------------------------------------------------------------------------------------------- CBA
_cba = {"ok": None, "t": 0}


def cba_reachable(force=False):
    if force or _cba["ok"] is None or time.time() - _cba["t"] > 120:
        _cba["ok"] = cbamod.CBA(log=lambda *_: None).reachable()
        _cba["t"] = time.time()
    return _cba["ok"]


def aliases():
    return {k: v for k, v in cbamod.load_aliases(ALIASES).items() if not k.startswith("_")}


def any_matcher():
    """For checks typed in the app (sector unknown): every sector's generic words."""
    words = set()
    for s in sect.SECTORS.values():
        words |= set(s["generic"])
    return cbamod.Matcher(sorted(words), aliases())


def do_check(app, c):
    say(f"CBA check: {c['name']}")
    try:
        res = cbamod.check(cbamod.CBA(log=say), any_matcher(), c["name"], c.get("address", ""))
        app.post(f"/api/helper/checks/{c['id']}", {"status": "done", "result": res})
        say(f"   -> {res['status']}")
    except Exception as e:  # CBA hiccup: report it; the officer can ask again
        app.post(f"/api/helper/checks/{c['id']}", {"status": "error", "result": {"status": "Error", "error": str(e)[:200]}})
        say(f"   -> error: {e}")


def do_waiting_checks(app):
    """Clear any CBA checks officers are waiting on (between steps of a long search)."""
    while cba_reachable():
        w = app.post("/api/helper/next", {"cbaReachable": True, "checksOnly": True})
        if w.get("type") != "check":
            return
        do_check(app, w["check"])


# ---------------------------------------------------------------------------------------------- one search
class Halt(Exception):
    def __init__(self, what):
        super().__init__(what)
        self.what = what  # pause | stop


def reject(r, s, center, radius, final=True):
    """Why a place is not a lead for sector s ('' = keep). Same rules as the Lead Finder."""
    if not r.get("coords"):
        return "no location"
    if geo.distance_m(center, r["coords"]) > radius:
        return "outside radius"
    cat = r.get("category", "")
    if cat and (not re.search(s["keep"], cat, re.I) or re.search(s["drop"], cat, re.I)):
        return "category"
    if final and not cat and not any(re.search(r"\b" + re.escape(w) + r"\b", r.get("name", ""), re.I)
                                     for q in s["queries"] for w in q.split() if len(w) > 2):
        return "no category"
    if re.search(s["drop_names"], r.get("name", ""), re.I):
        return "excluded name"
    if r.get("closed") == "Permanently closed":
        return "closed"
    return ""


class Search:
    def __init__(self, app, job, show=False):
        self.app, self.job, self.show = app, job, show
        self.id = job["id"]
        self.p = job["params"]
        self.cp = job.get("checkpoint") or {}
        self.places = job.get("places") or {}
        self.center, self.radius = tuple(self.p["center"]), float(self.p["radius"])
        self.dirty, self.logs = {}, []
        self.prog = {}
        self.control = "run"
        self.last = 0
        self.cba_pending = False

    # -- talking to the app
    def log(self, msg):
        say(msg)
        self.logs.append(f"{now()} {msg}")

    def progress(self, step, done, total, note=""):
        self.prog = {"step": step, "done": done, "total": total, "note": note[:120]}

    def mark(self, pl):
        self.dirty[pl["place_id"]] = pl

    def report(self, force=False, **final):
        if not force and not final and time.time() - self.last < REPORT_EVERY:
            return
        places = list(self.dirty.values())
        body = {"progress": self.prog, "checkpoint": self.cp, "log": self.logs, "places": places[:400],
                "busy": f"{self.job['label']}: {self.prog.get('step', '')} {self.prog.get('done', '')}/{self.prog.get('total', '')}",
                "cbaPending": self.cba_pending, **final}
        res = self.app.post(f"/api/helper/jobs/{self.id}", body)
        for pl in places[:400]:
            self.dirty.pop(pl["place_id"], None)
        self.logs = []
        self.last = time.time()
        self.control = res.get("control", "run")
        if res.get("pendingChecks") and not final:
            do_waiting_checks(self.app)
        if self.dirty and not final:  # more than one batch waiting
            self.report(force=True)

    def check(self):
        """Between steps: stop here if the officer (or Ctrl+C) asked to pause or stop."""
        if LOCAL["pause"]:
            self.control = "pause"
        if self.control in ("pause", "stop"):
            raise Halt(self.control)

    # -- the steps
    def run(self):
        done = self.cp.setdefault("done_steps", [])
        if self.cp.pop("recheck_cba", False):
            for pl in self.places.values():
                if pl.pop("cba", None) is not None:
                    self.mark(pl)
            if "cba" in done:
                done.remove("cba")
        self.log(("Resuming" if self.job.get("resumed") else "Starting") + f" search '{self.job['label']}'")
        try:
            if "maps" not in done or ("details" not in done and self.p.get("details", True)):
                with MapsReader(PROFILE, PLACE_CACHE, headed=self.show, log=self.log,
                                should_stop=lambda: LOCAL["pause"] or self.control != "run") as browser:
                    if "maps" not in done:
                        self.step_maps(browser)
                        done.append("maps")
                        self.report(force=True)
                    if "details" not in done:
                        self.step_details(browser)
                        done.append("details")
                        self.report(force=True)
            if "cba" not in done:
                if self.step_cba():
                    done.append("cba")
            self.step_priority()
            self.progress("report", 1, 1, "")
            self.log("Finished." + (" CBA check waits for the EOBI network." if self.cba_pending else ""))
            self.report(status="done", message="")
        except (Halt, Stopped):
            what = self.control if self.control in ("pause", "stop") else "pause"
            self.log("Paused. Press Resume in the app to carry on." if what == "pause" else "Stopped.")
            self.report(status="paused" if what == "pause" else "stopped",
                        message="Paused: resume any time." if what == "pause" else "Stopped.")
        except Blocked as e:
            self.log(f"Google robot check: {e}")
            self.report(status="error", message="Google asked to confirm this is a person. On the PC, close the helper, run "
                                                "start_helper.bat --show, solve the check in the browser window, then press Resume.")
        except NotConnected:
            raise
        except Exception as e:
            self.log("Error: " + traceback.format_exc()[-800:])
            self.report(status="error", message=f"{type(e).__name__}: {str(e)[:200]}. Press Resume to try again from where it stopped.")
        finally:
            LOCAL["pause"] = False

    def step_maps(self, browser):
        mode = self.p.get("mode", "standard")
        tile_r, depth = MODES[mode]
        tile_r = min(tile_r, self.radius)
        tiles = geo.grid(self.center, self.radius, tile_r)
        done_tiles = self.cp.setdefault("maps", {})  # "sector|query" -> tile numbers already searched
        jobs = [(k, q) for k in self.p["sectors"] for q in sect.get(k)["queries"]]
        total = len(jobs) * len(tiles)
        n = sum(len(v) for v in done_tiles.values())
        self.log(f"Google Maps: {len(jobs)} searches x {len(tiles)} tiles within {self.radius:,.0f} m ({mode})"
                 + (f", {n} already done" if n else ""))
        for key, q in jobs:
            s = sect.get(key)
            done = set(done_tiles.get(f"{key}|{q}", []))
            for i, t in enumerate(tiles):
                if i in done:
                    continue
                self.check()
                kept = 0
                for r in browser.search_area(q, t, tile_r, max_depth=depth):
                    pid = r.get("place_id")
                    if not pid or reject(r, s, self.center, self.radius, final=False):
                        continue
                    old = self.places.get(pid)
                    if old:
                        if q not in old.setdefault("queries", []):
                            old["queries"].append(q)
                        continue
                    r["sector"] = key
                    r["distance_m"] = round(geo.distance_m(self.center, r["coords"]))
                    r.setdefault("queries", [q])
                    r["rejected"] = ""
                    self.places[pid] = r
                    self.mark(r)
                    kept += 1
                done.add(i)
                done_tiles[f"{key}|{q}"] = sorted(done)
                n += 1
                self.progress("maps", n, total, f"{s['label']}: '{q}', {len(self.places)} places so far")
                self.report(force=True)  # checkpoint after every tile
        self.log(f"   {len(self.places)} places kept")

    def classify(self, pl):
        why = reject(pl, sect.get(pl["sector"]), self.center, self.radius)
        if why == "category":  # e.g. a 'call centre' whose page says software house
            for other in self.p["sectors"]:
                if other != pl["sector"] and not reject(pl, sect.get(other), self.center, self.radius):
                    pl["sector"] = other
                    return ""
        return why

    def step_details(self, browser):
        todo = [p for p in self.places.values() if not p.get("detail_done")]
        self.log(f"Opening {len(todo)} business pages for address / phone / website")
        for i, pl in enumerate(todo, 1):
            self.check()
            d = browser.details(pl)
            for k in ("address", "phone", "website", "category"):
                if d.get(k):
                    pl[k] = d[k]
            for k in ("plus_code", "located_in", "rating"):
                if d.get(k) is not None:
                    pl[k] = d.get(k, "")
            if d.get("reviews"):
                pl["reviews"] = max(pl.get("reviews") or 0, d["reviews"])
            pl["closed"] = d.get("closed", "") or pl.get("closed", "")
            pl["detail_done"] = True
            pl["rejected"] = self.classify(pl)
            self.mark(pl)
            self.progress("details", i, len(todo), pl.get("name", "")[:40])
            self.report()
        for pl in self.places.values():
            why = self.classify(pl)
            if why != pl.get("rejected", ""):
                pl["rejected"] = why
                self.mark(pl)
        browser.save_cache()

    def step_cba(self):
        """True when done; False when CBA can't be reached (the app keeps it waiting for the EOBI network)."""
        if not self.p.get("cba", True):
            return True
        if not cba_reachable(force=True):
            self.cba_pending = True
            self.log("CBA isn't reachable from this PC (not on the EOBI network). The check will run when a helper on the network is on.")
            return False
        self.cba_pending = False
        conn = cbamod.CBA(log=self.log)
        al = aliases()
        matchers = {k: cbamod.Matcher(sect.get(k)["generic"], al) for k in self.p["sectors"]}
        todo = [p for p in self.places.values() if not p.get("rejected") and "cba" not in p]
        self.log(f"Checking {len(todo)} businesses in CBA")
        for i, pl in enumerate(todo, 1):
            self.check()
            try:
                pl["cba"] = cbamod.check(conn, matchers.get(pl["sector"]) or any_matcher(), pl["name"], pl.get("address", ""))
            except Exception as e:
                pl["cba"] = {"status": "Error", "error": str(e)[:200], "matches": [], "near": ""}
            self.mark(pl)
            self.progress("cba", i, len(todo), f"{pl['name'][:30]}: {pl['cba']['status']}")
            self.report()
        return True

    def step_priority(self):
        for pl in self.places.values():
            if pl.get("rejected"):
                continue
            pri, why = sizing.priority(pl, sect.get(pl["sector"]))
            if pl.get("priority") != pri or pl.get("size_reason") != why:
                pl["priority"], pl["size_reason"] = pri, why
                self.mark(pl)


# ---------------------------------------------------------------------------------------------- main loop
GENERIC = set("""plaza tower towers center centre building heights mall complex arcade market trade
business shopping road rd block lahore karachi islamabad pakistan the and of floor main""".split())


KINDS = set("plaza tower towers center centre building heights mall complex arcade market trade house hub arcade".split())
CITY = set("lahore karachi islamabad rawalpindi pakistan".split())


def words(s):
    return [w for w in re.sub(r"[^a-z0-9 ]+", " ", (s or "").lower()).split() if w]


def pick_building(cards, name, center, max_km=25):
    """The search result that is this building: near the city, and carrying the name's own words
    ("Zohra Heights" needs "zohra"; "Capital Tower" needs "capital" and a tower-ish word if one was given)."""
    want = words(name)
    own = [w for w in want if w not in GENERIC and not w.isdigit()] or want
    best, best_score = None, 0.0
    for c in cards:
        coords = c.get("coords") or geo.place_coords(c.get("url", ""))
        if not coords:
            m = re.search(r"@(-?\d+\.\d+),(-?\d+\.\d+)", c.get("url", ""))
            coords = (float(m.group(1)), float(m.group(2))) if m else None
        if not coords or geo.distance_m(center, coords) > max_km * 1000:
            continue
        cname = words(c.get("name", ""))
        got = set(cname + words(c.get("address", "")))
        if not all(w in got for w in own):
            continue
        # "Golden Plaza" is a building: a "Golden Bakery" won't do
        if any(w in KINDS for w in want) and not any(w in KINDS for w in cname):
            continue
        score = sum(1 for w in want if w in got) / max(1, len(want))
        extra = [w for w in cname if w not in want and w not in CITY]
        score -= 0.1 * len(extra)  # the closest name wins over "... Apartments", "... Block B"
        if score > best_score:
            best, best_score = dict(c, coords=coords), score
    return best


class Locate(Search):
    """Find buildings on Google Maps by name (the app's Near me sends the ones it couldn't place)."""

    def run(self):
        items = self.p.get("items", [])
        done = set(self.cp.setdefault("located", []))
        found = sum(1 for pl in self.places.values() if pl.get("found"))
        self.log(("Resuming" if self.job.get("resumed") else "Starting") + f" finding {len(items)} buildings on Google Maps"
                 + (f", {len(done)} already done" if done else ""))
        try:
            with MapsReader(PROFILE, PLACE_CACHE, headed=self.show, log=self.log,
                            should_stop=lambda: LOCAL["pause"] or self.control != "run") as browser:
                for it in items:
                    if it["key"] in done:
                        continue
                    self.check()
                    q = ", ".join(x for x in (it["name"], it.get("vicinity", ""), it.get("city", "")) if x)
                    try:
                        cards = browser.search(q, self.center, 13, max_scrolls=2)
                    except (Blocked, Stopped, Halt):
                        raise
                    except Exception as e:
                        self.log(f"   '{q}': {type(e).__name__}, skipped")
                        cards = []
                    best = pick_building(cards, it["name"], self.center)
                    pl = {"place_id": "loc:" + it["key"], "name": it["name"], "key": it["key"], "office": it["office"],
                          "query": q, "found": bool(best), "coords": list(best["coords"]) if best else None,
                          "matched": (best or {}).get("name", ""), "url": (best or {}).get("url", "")}
                    found += bool(best)
                    self.places[pl["place_id"]] = pl
                    self.mark(pl)
                    done.add(it["key"])
                    self.cp["located"] = sorted(done)
                    self.log(f"   {it['name']}: " + (f"found ({best.get('name', '')})" if best else "not found"))
                    self.progress("locate", len(done), len(items), f"{found} found so far")
                    self.report()
                    browser._pause()
            self.progress("locate", len(items), len(items), f"{found} found")
            self.log(f"Finished: {found} of {len(items)} buildings found.")
            self.report(status="done", message="")
        except (Halt, Stopped):
            what = self.control if self.control in ("pause", "stop") else "pause"
            self.report(status="paused" if what == "pause" else "stopped", message="Paused." if what == "pause" else "Stopped.")
        except Blocked as e:
            self.log(f"Google robot check: {e}")
            self.report(status="error", message="Google asked to confirm this is a person. On the PC, close the helper, run "
                                                "start_helper.bat --show, solve the check in the browser window, then start again.")
        except NotConnected:
            raise
        except Exception as e:
            self.log("Error: " + traceback.format_exc()[-800:])
            self.report(status="error", message=f"{type(e).__name__}: {str(e)[:200]}. Start it again to carry on.")
        finally:
            LOCAL["pause"] = False


def heartbeat(app, stop):
    """Tell the app this PC is still on, even during a slow step."""
    while not stop.wait(30):
        try:
            app.post("/api/helper/hello", {"cbaReachable": bool(_cba["ok"]), "version": VERSION, "busy": STATE["busy"]}, tries=1)
        except Exception:
            pass


STATE = {"busy": ""}


def setup(force=False):
    os.makedirs(DATA, exist_ok=True)
    cfg = {}
    if os.path.exists(CONFIG) and not force:
        cfg = json.load(open(CONFIG, encoding="utf-8"))
    while not cfg.get("url") or not cfg.get("token"):
        print("\nConnect this PC to the Beat App.")
        print("In the app: Settings -> Office PC helper -> Connect a PC. It shows the address and a connection code.\n")
        url = input("App address (e.g. https://your-beat-app.vercel.app): ").strip().rstrip("/")
        token = input("Connection code (starts with bh_): ").strip()
        if not url.startswith("http"):
            url = "https://" + url
        try:
            r = App(url, token).post("/api/helper/hello", {"version": VERSION}, tries=1)
            cfg = {"url": url, "token": token}
            json.dump(cfg, open(CONFIG, "w", encoding="utf-8"))
            print(f"\nConnected as '{r.get('name')}'.\n")
        except NotConnected as e:
            print(f"\n{e}\n")
        except Exception as e:
            print(f"\nCouldn't reach {url}: {e}\n")
    return cfg


def main():
    ap = argparse.ArgumentParser(description="Beat App helper: Lead Finder searches and live CBA checks.")
    ap.add_argument("--setup", action="store_true", help="enter a new app address / connection code")
    ap.add_argument("--show", action="store_true", help="show the browser window (e.g. to solve a Google robot check)")
    a = ap.parse_args()
    cfg = setup(force=a.setup)
    app = App(cfg["url"], cfg["token"])

    def on_ctrl_c(*_):
        if STATE["busy"] and not LOCAL["pause"]:
            LOCAL["pause"] = True
            print("\nPausing after the current step (press Ctrl+C again to quit now) ...", flush=True)
        else:
            print("\nBye.")
            os._exit(0)
    signal.signal(signal.SIGINT, on_ctrl_c)

    stop = threading.Event()
    threading.Thread(target=heartbeat, args=(app, stop), daemon=True).start()
    say(f"Beat App helper {VERSION} for {cfg['url']}")
    ok = cba_reachable(force=True)
    say("CBA is reachable (EOBI network): live checks on." if ok else "CBA isn't reachable from here: searches run, CBA checks wait for the EOBI network.")
    say("Waiting for work. Leave this window open; press Ctrl+C to pause a search or quit.")
    idle_said = False
    while True:
        try:
            w = app.post("/api/helper/next", {"cbaReachable": cba_reachable(), "busy": ""})
            if w.get("type") == "check":
                STATE["busy"] = "CBA check"
                do_check(app, w["check"])
                idle_said = False
            elif w.get("type") == "job":
                STATE["busy"] = w["job"]["label"]
                job = w["job"]
                (Locate if (job.get("params") or {}).get("kind") == "locate" else Search)(app, job, show=a.show).run()
                idle_said = False
            else:
                STATE["busy"] = ""
                if not idle_said:
                    say("Nothing to do right now; checking every few seconds.")
                    idle_said = True
                time.sleep(IDLE_WAIT)
            STATE["busy"] = ""
        except NotConnected as e:
            say(f"{e} Run start_helper.bat --setup to connect again.")
            stop.set()
            return 1
        except Exception as e:
            say(f"Problem: {type(e).__name__}: {e}. Trying again in 30 s.")
            time.sleep(30)


if __name__ == "__main__":
    sys.exit(main())
