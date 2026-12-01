"""
One lead-finding job: Google Maps -> filter -> place pages -> CBA -> (LinkedIn) -> Excel + map.

Every step saves its result in the job folder (data/jobs/<id>/), so a stopped or failed job can be
resumed, and the CBA step can be run again later (e.g. once the PC is back on the EOBI network).
"""
import json
import os
import re
import threading
import time
import traceback
from datetime import datetime

from . import cba as cbamod
from . import geo, report, sectors as sect, sizing
from .maps import Blocked, MapsReader, Stopped

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
JOBS = os.path.join(DATA, "jobs")
PROFILE = os.path.join(DATA, "browser_profile")
PLACE_CACHE = os.path.join(DATA, "place_cache.json")
ALIASES = os.path.join(DATA, "aliases.json")
BROWSER_LOCK = threading.Lock()   # one browser (profile) at a time


def slug(s):
    return re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_")[:40] or "area"


class Job:
    STEPS = ["maps", "details", "cba", "linkedin", "report"]

    def __init__(self, job_id=None, params=None):
        if job_id:
            self.id = job_id
            self.dir = os.path.join(JOBS, job_id)
            self.state = json.load(open(self._p("job.json"), encoding="utf-8"))
        else:
            p = dict(params)
            p["center"] = list(geo.parse_location(p["location"])) if not p.get("center") else list(p["center"])
            p.setdefault("radius", 1000)
            p.setdefault("mode", "standard")
            p.setdefault("details", True)
            p.setdefault("cba", True)
            p.setdefault("linkedin", False)
            p.setdefault("headed", False)
            p.setdefault("home", "lahore")
            for s in p["sectors"]:
                sect.get(s)
            label = p.get("label") or f"{p['center'][0]:.4f}_{p['center'][1]:.4f}"
            self.id = datetime.now().strftime("%Y%m%d-%H%M%S") + "_" + slug(label)
            self.dir = os.path.join(JOBS, self.id)
            os.makedirs(self.dir, exist_ok=True)
            self.state = {"id": self.id, "params": p, "label": label, "created": time.time(),
                          "status": "queued", "done_steps": [], "progress": {}, "message": "", "files": {}}
            self.save()
        self.stop_flag = False
        self.log_lines = []
        self.state["folder"] = self.dir  # shown in the app and the Excel so people can find the files

    # ------------------------------------------------------------------ state
    def _p(self, name):
        return os.path.join(self.dir, name)

    @property
    def params(self):
        return self.state["params"]

    def save(self):
        tmp = self._p("job.json.tmp")
        json.dump(self.state, open(tmp, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        os.replace(tmp, self._p("job.json"))

    def log(self, msg):
        line = f"{datetime.now():%H:%M:%S} {msg}"
        self.log_lines.append(line)
        self.log_lines = self.log_lines[-400:]
        with open(self._p("log.txt"), "a", encoding="utf-8") as f:
            f.write(line + "\n")
        print(line, flush=True)

    STEP_NAMES = {"maps": "Searching Google Maps", "details": "Reading business pages",
                  "cba": "Checking CBA registration", "linkedin": "Looking up LinkedIn sizes", "report": "Writing report"}

    def progress(self, step, done, total, note=""):
        old = self.state.get("progress") or {}
        same = old.get("step") == step and done >= (old.get("done") or 0)
        t0 = old.get("t0") if same and old.get("t0") else time.time()  # when this count started (for time left)
        self.state["progress"] = {"step": step, "done": done, "total": total, "note": note, "t0": t0}
        # console: one line per ~10% of a step, so a command-line run shows where it is
        if total and (done == total or done == 1 or done % max(1, total // 10) == 0):
            left = ""
            if 0 < done < total:
                secs = (time.time() - t0) / done * (total - done)
                left = f", about {max(1, round(secs / 60))} min left"
            print(f"   [{self.STEP_NAMES.get(step, step)}: {done} of {total}{left}]", flush=True)

    def load(self, name, default):
        p = self._p(name)
        return json.load(open(p, encoding="utf-8")) if os.path.exists(p) else default

    def dump(self, name, obj):
        tmp = self._p(name + ".tmp")
        json.dump(obj, open(tmp, "w", encoding="utf-8"), indent=1, ensure_ascii=False)
        os.replace(tmp, self._p(name))

    # ------------------------------------------------------------------ run
    def run(self, redo=()):
        """Run the remaining steps. redo: steps to run again even if done (e.g. ('cba', 'report'))."""
        done = [s for s in self.state["done_steps"] if s not in redo]
        self.state.update(status="running", message="", done_steps=done)
        self.save()
        self.log(f"Results will be saved in: {self.dir}")
        try:
            need_browser = any(s not in done for s in ("maps", "details")) or (
                self.params["linkedin"] and "linkedin" not in done)
            if need_browser:
                with BROWSER_LOCK, MapsReader(PROFILE, PLACE_CACHE, headed=self.params["headed"], log=self.log,
                                              should_stop=lambda: self.stop_flag) as browser:
                    self._step("maps", lambda: self.step_maps(browser))
                    self._step("details", lambda: self.step_details(browser))
                    self._step("cba", self.step_cba)
                    self._step("linkedin", lambda: self.step_linkedin(browser))
            else:
                self._step("cba", self.step_cba)
                self._step("linkedin", lambda: None)
            self._step("report", self.step_report)
            self.state["status"] = "done"
            self.log("Finished.")
        except Stopped:
            self.state.update(status="stopped", message="Stopped. Press Resume to continue where it left off.")
            self.log("Stopped by user.")
        except Blocked as e:
            self.state.update(status="error", message=str(e))
            self.log(f"Blocked: {e}")
        except Exception as e:
            self.state.update(status="error", message=f"{type(e).__name__}: {e}")
            self.log("Error: " + traceback.format_exc())
        finally:
            self.save()
        return self.state["status"]

    def _step(self, name, fn):
        if name in self.state["done_steps"]:
            return
        self.state["message"] = name
        self.save()
        fn()
        self.state["done_steps"].append(name)
        self.save()

    # ------------------------------------------------------------------ steps
    def step_maps(self, browser):
        p = self.params
        center, radius = tuple(p["center"]), float(p["radius"])
        places = self.load("places.json", {})
        sectors_done = self.state.setdefault("maps_sectors_done", [])
        for key in p["sectors"]:
            if key in sectors_done:
                continue
            s = sect.get(key)
            self.log(f"Google Maps: {s['label']} within {radius:,.0f} m ({p['mode']})")
            found = browser.collect(s["queries"], center, radius, p["mode"],
                                    progress=lambda d, t, n: self.progress("maps", d, t, f"{s['label']}: {n} places"))
            kept = 0
            for r in found:
                why = self.reject(r, s, center, radius, final=False)
                if why or r["place_id"] in places:
                    continue
                r["sector"] = key
                r["distance_m"] = round(geo.distance_m(center, r["coords"]))
                places[r["place_id"]] = r
                kept += 1
            self.log(f"   {len(found)} places listed, {kept} kept for {s['label']}")
            sectors_done.append(key)
            self.dump("places.json", places)
            self.save()
        self.state["counts"] = {"places": len(places)}

    def classify(self, pl):
        """Final check of a place: '' if it is a lead for its sector (moving it to another selected sector
        when its place page shows a different category, e.g. a 'call centre' that is a software house)."""
        center, radius = tuple(self.params["center"]), float(self.params["radius"])
        why = self.reject(pl, sect.get(pl["sector"]), center, radius)
        if why == "category":
            for other in self.params["sectors"]:
                if other != pl["sector"] and not self.reject(pl, sect.get(other), center, radius):
                    pl["sector"] = other
                    return ""
        return why

    @staticmethod
    def reject(r, s, center, radius, final=True):
        """Why a place is not a lead for sector s ('' = keep). Before the place page is read (final=False)
        a missing category is tolerated, because the place page usually shows it."""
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

    def step_details(self, browser):
        places = self.load("places.json", {})
        if not self.params["details"]:
            return
        todo = [p for p in places.values() if not p.get("detail_done")]
        self.log(f"Opening {len(todo)} place pages for full address / phone / website")
        self.progress("details", 0, len(todo))
        for i, pl in enumerate(todo, 1):
            d = browser.details(pl)
            for k in ("address", "phone", "website", "category"):
                if d.get(k):
                    pl[k] = d[k]
            for k in ("plus_code", "located_in"):
                pl[k] = d.get(k, "")
            if d.get("reviews"):
                pl["reviews"] = max(pl.get("reviews") or 0, d["reviews"])
            pl["closed"] = d.get("closed", "") or pl.get("closed", "")
            pl["detail_done"] = True
            self.progress("details", i, len(todo), pl["name"][:40])
            if i % 10 == 0:
                self.dump("places.json", places)
        # a place page may show a closure or a category the list did not
        for pl in places.values():
            pl["rejected"] = self.classify(pl)
        self.dump("places.json", places)
        browser.save_cache()

    def step_cba(self):
        places = self.load("places.json", {})
        if not self.params["cba"]:
            return
        conn = cbamod.CBA(log=self.log)
        if not conn.reachable():
            self.state["cba_unreachable"] = True
            self.log("CBA (EOBI intranet) is not reachable from this PC - skipping the registration check. "
                     "Open this job later on the EOBI network and press 'Check CBA again'.")
            return
        self.state["cba_unreachable"] = False
        aliases = {k: v for k, v in cbamod.load_aliases(ALIASES).items() if not k.startswith("_")}
        matchers = {k: cbamod.Matcher(sect.get(k)["generic"], aliases) for k in self.params["sectors"]}
        todo = [p for p in places.values() if not p.get("rejected") and "cba" not in p]
        self.log(f"Checking {len(todo)} businesses in CBA")
        self.progress("cba", 0, len(todo))
        for i, pl in enumerate(todo, 1):
            if self.stop_flag:
                raise Stopped()
            try:
                pl["cba"] = cbamod.check(conn, matchers[pl["sector"]], pl["name"], pl.get("address", ""),
                                         home=self.params["home"].lower())
            except Exception as e:
                pl["cba"] = {"status": "Error", "error": str(e)[:200], "matches": [], "near": ""}
            self.progress("cba", i, len(todo), f"{pl['name'][:30]}: {pl['cba']['status']}")
            if i % 10 == 0:
                self.dump("places.json", places)
        self.dump("places.json", places)

    def step_linkedin(self, browser):
        if not self.params["linkedin"]:
            return
        from .linkedin import LinkedIn
        places = self.load("places.json", {})
        li = LinkedIn(browser.ctx, log=self.log)
        if not li.ready():
            self.log("LinkedIn: not signed in - skipping. Use 'Sign in to LinkedIn' first.")
            return
        todo = [p for p in places.values() if not p.get("rejected") and sect.get(p["sector"])["linkedin"]
                and (p.get("cba") or {}).get("status", "Not registered") in ("Not registered", "Possible match – verify")
                and "linkedin" not in p]
        self.log(f"LinkedIn: looking up {len(todo)} companies")
        self.progress("linkedin", 0, len(todo))
        for i, pl in enumerate(todo, 1):
            if self.stop_flag:
                raise Stopped()
            pl["linkedin"] = li.lookup(pl["name"])
            if pl["linkedin"].get("error") == "signed out":
                self.log("LinkedIn signed out - stopping LinkedIn lookups.")
                pl.pop("linkedin")
                break
            self.progress("linkedin", i, len(todo), pl["name"][:40])
            if i % 10 == 0:
                self.dump("places.json", places)
        self.dump("places.json", places)

    def step_report(self):
        self.progress("report", 0, 0)
        places = self.load("places.json", {})
        rows = []
        for pl in places.values():
            pl["rejected"] = pl.get("rejected") or self.classify(pl)
            if pl["rejected"]:
                continue
            s = sect.get(pl["sector"])
            pl["priority"], pl["size_reason"] = sizing.priority(pl, s)
            rows.append(pl)
        name = f"Leads_{slug(self.state['label'])}_{datetime.now():%Y-%m-%d}"
        xlsx = report.excel(rows, self, os.path.join(self.dir, name + ".xlsx"))
        html = report.leads_map(rows, self, os.path.join(self.dir, name + "_map.html"))
        self.state["files"] = {"excel": os.path.basename(xlsx), "map": os.path.basename(html)}
        self.state["counts"] = report.counts(rows)
        self.log(f"Excel report: {xlsx}")
        self.log(f"Leads map:    {html}")


def list_jobs():
    if not os.path.isdir(JOBS):
        return []
    out = []
    for d in sorted(os.listdir(JOBS), reverse=True):
        p = os.path.join(JOBS, d, "job.json")
        if os.path.exists(p):
            try:
                out.append(json.load(open(p, encoding="utf-8")))
            except ValueError:
                pass
    return out
