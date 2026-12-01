"""
EOBI CBA lookups (read-only): employer name search + employer detail page, and name matching.

Only works from a PC inside the EOBI network. Nothing is ever submitted that changes data.
"""
import difflib
import json
import os
import re
import time
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup

from .sectors import COMMON

BASE = "http://intranet.eobi.gov.pk/intra/CBA/"
SEARCH_URL = BASE + "employer_name_index_cba.php"
DELAY = 0.6                      # seconds between requests: go easy on the server
MATCH, POSSIBLE = 0.9, 0.65      # name score needed for "registered" / "possible match"


# ---------------------------------------------------------------------- HTTP
class CBA:
    def __init__(self, log=print):
        self.s = requests.Session()
        self.s.headers["User-Agent"] = "Mozilla/5.0 (EOBI lead finder)"
        self.log = log

    def _req(self, method, url, tries=3, **kw):
        for attempt in range(tries):
            time.sleep(DELAY)
            try:
                r = self.s.request(method, url, timeout=(8, 60), **kw)
                r.raise_for_status()
                return r
            except requests.RequestException as e:
                if attempt == tries - 1:
                    raise
                self.log(f"   CBA request failed ({type(e).__name__}), retrying ...")
                time.sleep(3 * (attempt + 1))

    def reachable(self):
        try:
            return self._req("GET", BASE + "EOBI-CBA.htm", tries=1).status_code == 200
        except requests.RequestException:
            return False

    def search(self, term):
        """POST the name search (the server ignores GET). Returns one dict per employer row."""
        term = re.sub(r"['\"`’;]", "", term).strip()  # the server pastes the term into SQL unescaped
        if len(term) < 3:
            return []
        html = self._req("POST", SEARCH_URL, data={"ereg": "", "ename": term, "Enter": "Submit"}).text
        soup = BeautifulSoup(html, "html.parser")
        rows, header = [], None
        for tr in soup.find_all("tr"):
            texts = [clean(c.get_text(" ")) for c in tr.find_all(["td", "th"])]
            if header is None:
                if any("Main Code" in t for t in texts) and any(t.startswith("Name") for t in texts):
                    header = texts
                continue
            if len(texts) < 4 or not any(texts):
                continue
            row = {header[i] if i < len(header) else f"col{i}": texts[i] for i in range(len(texts))}
            row["_links"] = [urljoin(SEARCH_URL, a["href"]) for a in tr.find_all("a", href=True)]
            rows.append({"name": field(row, "Name"), "main_code": field(row, "Main Code"),
                         "sub_code": field(row, "Sub Code"), "region": field(row, "Region"),
                         "pr03_ips": field(row, "IPs Reported"), "_links": row["_links"]})
        return rows

    def detail(self, row):
        """Open the employer detail page of a search row. Returns (info dict, payments list)."""
        for url in row.get("_links", []):
            if "details" not in url and "empdetails" not in url:
                continue
            html = self._req("GET", url).text
            if "Main Code" in html or "Employer Details" in html:
                return parse_detail(html)
        return {}, []


def clean(t):
    return re.sub(r"\s+", " ", (t or "").replace("\xa0", " ")).strip()


def field(row, *keys):
    for k in row:
        for key in keys:
            if key.lower() in k.lower():
                return row[k]
    return ""


def parse_detail(html):
    soup = BeautifulSoup(html, "html.parser")
    info, payments = {}, []
    for tr in soup.find_all("tr"):
        texts = [clean(td.get_text(" ")) for td in tr.find_all(["td", "th"])]
        if texts and re.fullmatch(r"\d{1,2}-[A-Za-z]{3}-\d{2,4}", texts[0]) and len(texts) >= 4:
            payments.append({"date": texts[0], "total": texts[-2], "ips": texts[-1],
                             "period": f"{texts[2]} to {texts[3]}"})
        elif len(texts) in (2, 4):
            for i in range(0, len(texts) - 1, 2):
                if texts[i] and texts[i] not in info:
                    info[texts[i]] = texts[i + 1]
    return info, payments


def to_num(s):
    try:
        return int(float(str(s).replace(",", "").strip()))
    except ValueError:
        return s or ""


# ---------------------------------------------------------------------- matching
def stem(w):
    if len(w) <= 4:
        return w
    return re.sub(r"ies$", "y", w) if w.endswith("ies") else re.sub(r"s$", "", w)


class Matcher:
    """Scores how well an EOBI employer name matches a business name, for one sector's vocabulary."""

    def __init__(self, generic_words, aliases=None):
        self.generic = {stem(w) for w in generic_words} | set(generic_words)
        self.aliases = {k.lower(): v for k, v in (aliases or {}).items()}

    def tokens(self, name):
        n = (name or "").lower().replace("&", " and ").replace("'", "")
        n = re.sub(r"[^a-z0-9 ]", " ", n)
        return [stem(w) for w in n.split() if w not in COMMON and len(w) > 1]

    @staticmethod
    def core(name):
        """'IRG Global - Web & Mobile App ... | BPO' -> 'IRG Global'; drop brackets and legal suffixes."""
        n = re.split(r"\s+[|\-–—]\s+|\s*\|\s*|\s*[,:]\s+(?=[A-Za-z])", name or "")[0]
        n = re.sub(r"\(.*?\)|®|™", " ", n)
        return " ".join(w for w in re.sub(r"[^A-Za-z0-9 &.']", " ", n).split()
                        if w.lower().strip(".") not in COMMON)

    def distinct(self, name):
        t = self.tokens(self.core(name))
        return [w for w in t if w not in self.generic] or t

    @staticmethod
    def _has(w, pool):
        return w in pool or (len(w) >= 5 and any(difflib.SequenceMatcher(None, w, x).ratio() >= 0.88 for x in pool))

    @staticmethod
    def _runs(tb):
        return {"".join(tb[i:j]) for i in range(len(tb)) for j in range(i + 2, min(len(tb), i + 4) + 1)}

    def _found(self, w, tb):
        return self._has(w, set(tb)) or w in self._runs(tb)

    def score(self, ours, theirs):
        """0-1. All our distinctive words must be in their name; our generic words count too; extra
        distinctive words on their side ('MOTIVE PLUS' for 'Motive') lower the score."""
        da, ta, tb = self.distinct(ours), self.tokens(self.core(ours)), self.tokens(theirs)
        if not da or not tb:
            return 0.0
        cover = sum(1 for w in da if self._found(w, tb)) / len(da)
        if cover < 1:
            return round(0.5 * cover, 3)
        gen = [w for w in ta if w in self.generic]
        hit = lambda w: self._found(w, tb) or any(x.startswith(w) or w.startswith(x) for x in tb if min(len(x), len(w)) >= 4)
        gen_cover = sum(1 for w in gen if hit(w)) / len(gen) if gen else 1.0
        db = [w for w in tb if w not in self.generic] or tb
        da_runs = self._runs(da) | set(da)
        extra = sum(1 for w in db if not self._has(w, set(da)) and not any(w in r for r in da_runs if len(w) >= 2)) / len(db)
        return round((0.6 + 0.4 * gen_cover) * (1 - 0.6 * extra), 3)

    def aliases_for(self, name):
        """Other names a business may be registered under (aliases.json), e.g. 10Pearls -> Ten Pearls."""
        c = " " + re.sub(r"[^a-z0-9]+", " ", self.core(name).lower()) + " "
        out = []
        for k, v in self.aliases.items():
            if " " + re.sub(r"[^a-z0-9]+", " ", k).strip() + " " in c:
                out += v
        return out

    def best_score(self, name, theirs):
        return max(self.score(n, theirs) for n in [name] + self.aliases_for(name))

    def search_terms(self, name):
        core = self.core(name).upper().replace(".", "")
        words = core.split()
        da = [w.upper() for w in self.distinct(name)]
        terms = []
        if len(words) >= 2:
            terms.append(" ".join(words[:2]))
        if da and len(da[0]) >= 4:
            terms.append(da[0])
        elif da and len(words) == 1:
            terms.append(da[0])
        if len(da) >= 2:
            terms.append(" ".join(da[:2]))
        m = re.match(r"^(\d+)([A-Z]{3,})$", da[0] if da else "")
        if m:
            terms.append(f"{m.group(1)} {m.group(2)}")                       # 10PEARLS -> 10 PEARLS
        first = self.core(name).split()[0] if self.core(name) else ""
        split = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", first).upper()
        if " " in split:
            terms.append(split)                                              # FiveRivers -> FIVE RIVERS
        for a in self.aliases_for(name):
            terms.extend(self.search_terms_plain(a))
        out = []
        for t in terms:
            t = re.sub(r"['\"`’]", "", t).strip()
            if len(t) >= 3 and t not in out:
                out.append(t)
        return out[:5]

    def search_terms_plain(self, name):
        words = self.core(name).upper().replace(".", "").split()
        return [" ".join(words[:2])] if len(words) >= 2 else words


def addr_overlap(ours, theirs):
    stop = {"road", "rd", "block", "lahore", "near", "main", "opp", "street", "no", "plot", "office", "floor",
            "pakistan", "punjab", "54000", "shop", "building", "plaza", "lg", "ug", "gf"}
    a = set(re.findall(r"[a-z0-9]+", (ours or "").lower())) - stop
    b = set(re.findall(r"[a-z0-9]+", (theirs or "").lower())) - stop
    return round(len(a & b) / len(a), 3) if a else 0.0


def check(cba, matcher, name, address="", open_details=3, home="lahore"):
    """Look a business up in CBA. Returns a dict with status, best match and near misses."""
    seen, tried = {}, []
    for term in matcher.search_terms(name):
        tried.append(term)
        for r in cba.search(term):
            key = (r["main_code"], r["sub_code"])
            r["score"] = matcher.best_score(name, r["name"])
            if key not in seen or r["score"] > seen[key]["score"]:
                seen[key] = r
        if any(c["score"] >= MATCH for c in seen.values()):
            break
    ranked = sorted(seen.values(), key=lambda c: (-c["score"], home not in c["region"].lower()))
    good = [c for c in ranked if c["score"] >= POSSIBLE][:open_details]
    for c in good:
        info, pays = cba.detail(c)
        c.update(status=info.get("Status", ""), eobi_address=info.get("Address", ""),
                 reg_date=info.get("Registration Date", ""),
                 ips_current=to_num(info.get("IPs Currently Associated with this Employer", "") or (0 if info else "")),
                 last_pay=pays[0]["date"] if pays else "", last_amount=to_num(pays[0]["total"]) if pays else "",
                 last_pay_ips=to_num(pays[0]["ips"]) if pays else "")
        c["addr"] = addr_overlap(address, c.get("eobi_address", ""))
        c.pop("_links", None)
    # same name score: prefer the branch whose address matches ours, then a Lahore region
    good.sort(key=lambda c: (-c["score"], -c.get("addr", 0), home not in c["region"].lower()))
    near = [c for c in ranked if c not in good and c["score"] >= 0.3][:4]
    res = {"searched": " | ".join(tried), "matches": good,
           "near": "; ".join(f"{c['name']} [{c['main_code']}, {c['region']}]" for c in near)}
    res["status"] = status_of(good, home)
    return res


def status_of(matches, home="lahore"):
    if not matches:
        return "Not registered"
    b = matches[0]
    strong = b["score"] >= MATCH or (b["score"] >= 0.75 and b.get("addr", 0) >= 0.5)
    if not strong:
        return "Possible match – verify"
    st = b.get("status", "")
    if st and st.lower() != "active":
        return f"Registered but {st}"
    return "Registered" if home in b["region"].lower() else "Registered (other region)"


def load_aliases(path):
    if path and os.path.exists(path):
        return json.load(open(path, encoding="utf-8"))
    return {}
