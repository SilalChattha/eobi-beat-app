"""
The EOBI directory from CBA's Oracle database (read-only).

The office PC helper reads every registered employer from CBA's database, keeps a copy on this PC
(data/eobi_cache.sqlite), and sends the app only what changed. The copy also answers live CBA checks and
Lead Finder's CBA step instantly, and is used to find businesses on our lists that are registered.

Files in data/ (never shared, never sent to the app):
  cba_db.json        the connection: user, address, and the password encrypted with Windows (DPAPI)
  cba_map.json       which table and columns hold the employers (guessed by --db; can be edited)
  cba_schema.txt     table and column names found in the database (no data), to send if the guess is wrong
  eobi_cache.sqlite  this PC's copy of the directory
"""
import base64
import datetime as dt
import decimal
import difflib
import hashlib
import json
import os
import re
import sqlite3
import sys

from leadfinder import cba as cbamod

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
DB_CONFIG = os.path.join(DATA, "cba_db.json")
MAP_FILE = os.path.join(DATA, "cba_map.json")
SCHEMA_FILE = os.path.join(DATA, "cba_schema.txt")
CACHE_FILE = os.path.join(DATA, "eobi_cache.sqlite")
INSTANT_CLIENT = os.path.join(DATA, "instantclient")

FIELDS = ("main_code", "sub_code", "name", "region", "city", "status", "reg_date", "ips")


class DbProblem(RuntimeError):
    pass


# ---------------------------------------------------------------------------------------------- the password
def _dpapi(data, protect):
    """Windows' own encryption for this Windows user (DPAPI). Returns None off Windows."""
    if sys.platform != "win32":
        return None
    import ctypes
    from ctypes import wintypes

    class BLOB(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    buf = ctypes.create_string_buffer(data, len(data))
    blob_in, blob_out = BLOB(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), BLOB()
    fn = ctypes.windll.crypt32.CryptProtectData if protect else ctypes.windll.crypt32.CryptUnprotectData
    if not fn(ctypes.byref(blob_in), None, None, None, None, 0, ctypes.byref(blob_out)):
        raise DbProblem("Windows couldn't unlock the saved CBA password. Run start_helper.bat --db again.")
    try:
        return ctypes.string_at(blob_out.pbData, blob_out.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(blob_out.pbData)


def hide(pw):
    enc = _dpapi(pw.encode("utf-8"), True)
    return {"password_dpapi": base64.b64encode(enc).decode()} if enc else {"password_b64": base64.b64encode(pw.encode()).decode()}


def reveal(cfg):
    if cfg.get("password_dpapi"):
        return _dpapi(base64.b64decode(cfg["password_dpapi"]), False).decode("utf-8")
    return base64.b64decode(cfg.get("password_b64", "")).decode("utf-8")


# ---------------------------------------------------------------------------------------------- connection
def parse_connection(s):
    """Understands  user/password@host:port/service,  jdbc:oracle:thin:user/password@host:port:SID,
    .NET style  User Id=..;Password=..;Data Source=..,  or just the address. Returns (user, password, dsn)."""
    s = (s or "").strip().strip('"')
    user = pw = ""
    if ";" in s and "=" in s:
        kv = {k.strip().lower(): v.strip() for k, v in (p.split("=", 1) for p in s.split(";") if "=" in p)}
        user = kv.get("user id") or kv.get("uid") or kv.get("user") or kv.get("username") or ""
        pw = kv.get("password") or kv.get("pwd") or ""
        dsn = kv.get("data source") or kv.get("dsn") or kv.get("server") or ""
    else:
        s = re.sub(r"^jdbc:oracle:thin:", "", s, flags=re.I)
        m = re.match(r"^([^/@\s]+)/(.*)@([^@]+)$", s)   # the last @ separates the address (a password may contain @)
        if m:
            user, pw, dsn = m.group(1), m.group(2), m.group(3)
        else:
            dsn = s[1:] if s.startswith("@") else s
    m = re.fullmatch(r"/{0,2}([^:/\s]+):(\d+):([A-Za-z0-9_$#.]+)", dsn)   # host:port:SID (old style)
    if m:
        dsn = f"(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST={m.group(1)})(PORT={m.group(2)}))(CONNECT_DATA=(SID={m.group(3)})))"
    return user, pw, dsn.lstrip("/") if dsn.startswith("//") else dsn


def configured():
    return os.path.exists(DB_CONFIG)


def load_config():
    return json.load(open(DB_CONFIG, encoding="utf-8"))


_thick = {"on": False}


def _find_oci():
    """The folder holding oci.dll under data/instantclient, however deep the zip was unpacked."""
    if not os.path.isdir(INSTANT_CLIENT):
        return None
    for dirpath, _dirs, files in os.walk(INSTANT_CLIENT):
        if any(f.lower() == "oci.dll" for f in files):
            return dirpath
    return None


def _thick_mode():
    import struct
    import oracledb
    if _thick["on"]:
        return
    lib = _find_oci()
    bits = struct.calcsize("P") * 8
    if lib is None:
        where = ("there's a data\\instantclient folder but no oci.dll inside it, so the zip may not have unpacked fully"
                 if os.path.isdir(INSTANT_CLIENT) else "there's no data\\instantclient folder yet")
        raise DbProblem(
            "This CBA database is an older Oracle version, so the helper needs Oracle Instant Client 19c on this PC, "
            f"and {where}. From oracle.com download 'Instant Client for Microsoft Windows (x64)', version 19c "
            "(not 21c or 23ai: they can't connect to old databases), file instantclient-basic-windows.x64-19.xx.zip. "
            f"Unzip it into {INSTANT_CLIENT} (any folder depth is fine), then run start_helper.bat --db again.")
    try:
        oracledb.init_oracle_client(lib_dir=lib)
        _thick["on"] = True
    except Exception as e:
        msg = str(e)
        hint = ""
        if bits != 64:
            hint = f" This Python is {bits}-bit: install 64-bit Python, or use the 32-bit Instant Client."
        elif "DPI-1047" in msg or "module could not be found" in msg.lower():
            hint = (" Windows found Oracle's files but couldn't load them: install Microsoft's 'Visual C++ Redistributable "
                    "for Visual Studio 2015-2022 (x64)' (vc_redist.x64.exe from microsoft.com), restart the PC, and try again.")
        elif "DPI-1072" in msg:
            hint = " This Instant Client is too old for the helper: use version 19c."
        raise DbProblem(f"Oracle Instant Client is in {lib} but couldn't be started.{hint} ({msg.splitlines()[0][:220]})")


def connect(cfg=None):
    """A read-only connection to CBA's database (or, for testing, a SQLite file: dsn 'sqlite:path')."""
    cfg = cfg or load_config()
    if cfg["dsn"].startswith("sqlite:"):
        return sqlite3.connect(cfg["dsn"][7:])
    import oracledb
    pw = reveal(cfg)
    if cfg.get("thick"):
        _thick_mode()
    try:
        return oracledb.connect(user=cfg["user"], password=pw, dsn=cfg["dsn"], tcp_connect_timeout=10)
    except oracledb.Error as e:
        msg = str(e)
        if not _thick["on"] and re.search(r"DPY-3010|DPY-3015|DPY-4011|DPY-3008", msg):
            _thick_mode()
            cfg["thick"] = True
            save_config(cfg)
            return oracledb.connect(user=cfg["user"], password=pw, dsn=cfg["dsn"])
        raise DbProblem(f"Couldn't connect to the CBA database: {msg.splitlines()[0][:200]}")


def save_config(cfg):
    os.makedirs(DATA, exist_ok=True)
    json.dump(cfg, open(DB_CONFIG, "w", encoding="utf-8"), indent=1)


def is_sqlite(conn):
    return isinstance(conn, sqlite3.Connection)


def reachable():
    if not configured():
        return False
    try:
        c = connect()
        c.close()
        return True
    except Exception:
        return False


# ---------------------------------------------------------------------------------------------- finding the employer table
GUESS = {
    "main_code": r"^(MAIN_?CODE|MAIN_?CD|EMPR?_?MAIN_?CO?DE?|EMP(LOYER)?_?(CODE|CD|NO|REG_?NO)|EMPR_?(CODE|CD|NO)|REG(ISTRATION)?_?(NO|CODE|NUM)|EREG|EMPLOYER_?ID)$",
    "sub_code": r"^(SUB_?CODE|SUB_?CD|EMPR?_?SUB_?CO?DE?|BRANCH_?(CODE|NO|CD))$",
    "name": r"^(EMP(LOYER)?_?NAME|EMPR_?NAME|NAME|E_?NAME|ESTAB\w*_?NAME|FIRM_?NAME|BUSINESS_?NAME|COMPANY_?NAME|EMP_?TITLE)$",
    "region": r"^(REGION(_?(NAME|DESC|CODE|ID|CD))?|RO_?(NAME|CODE|ID|CD)?|REG_?OFF\w*|ZONE(_?NAME)?|OFFICE_?(NAME|CODE))$",
    "city": r"^(CITY(_?NAME)?|DISTRICT(_?NAME)?|TEHSIL|TOWN)$",
    "status": r"^(STATUS|EMPR?_?STATUS|ACTIVE(_?FLAG)?|IS_?ACTIVE|EMP_?STAT)$",
    "reg_date": r"^(REG(ISTRATION)?_?DA?TE?|DATE_?OF_?REG\w*|DOR|COVERAGE_?DATE|ENTRY_?DATE|REG_?DT)$",
    "ips": r"^(IPS?|NO_?OF_?(IPS?|EMP\w*|WORKERS)|TOTAL_?IPS?|INSURED\w*|EMP_?COUNT|STRENGTH)$",
    "business": r"^(NATURE\w*|BUSINESS_?TYPE|INDUSTRY\w*|CATEGORY)$",
    "phone": r"^(PHONE\w*|TEL\w*|MOBILE\w*|CONTACT_?NO)$",
}
ADDRESS = r"(ADD?RESS|ADDR)"
PERSON = r"^(CNIC|NIC|FATHER\w*|DOB|DATE_?OF_?BIRTH|GENDER|SEX)$"
SYSTEM_OWNERS = {"SYS", "SYSTEM", "OUTLN", "XDB", "MDSYS", "CTXSYS", "WMSYS", "ORDSYS", "OLAPSYS", "DBSNMP", "APEX_PUBLIC_USER",
                 "EXFSYS", "DVSYS", "LBACSYS", "ORDDATA", "AUDSYS", "GSMADMIN_INTERNAL", "OJVMSYS", "APPQOSSYS", "FLOWS_FILES"}


def guess_columns(cols):
    up = [c.upper() for c in cols]
    m = {}
    for f, rx in GUESS.items():
        hit = [c for c in up if re.match(rx, c)]
        if hit:
            m[f] = cols[up.index(hit[0])]
    m["address"] = [cols[i] for i, c in enumerate(up) if re.search(ADDRESS, c) and not re.search(r"MAIL|WEB|IP_", c)][:4]
    return m


def _table_score(name, cols):
    up = [c.upper() for c in cols]
    g = guess_columns(cols)
    s = 0
    s += 40 if "name" in g else 0
    s += 40 if "main_code" in g else 0
    s += 10 * sum(1 for k in ("sub_code", "region", "status", "reg_date", "ips") if k in g) + (5 if g["address"] else 0)
    n = name.upper()
    s += 30 if re.search(r"EMPLOYER|EMPR", n) else 0
    s += 20 if n.endswith("CB_EMPLOYERS") or n.endswith("EMPLOYERS") else 0
    s -= 60 if any(re.match(PERSON, c) for c in up) else 0          # insured persons, not employers
    s -= 15 if re.search(r"HIST|LOG|AUDIT|BAK|TEMP|TMP|_OLD", n) else 0
    return s, g


def inspect(conn, log=print):
    """Find the employer table. Writes cba_schema.txt (names only, no data) and a guessed cba_map.json."""
    found = []
    if is_sqlite(conn):
        names = [r[0] for r in conn.execute("select name from sqlite_master where type in ('table','view')")]
        for t in names:
            cols = [r[1] for r in conn.execute(f'pragma table_info("{t}")')]
            found.append((t, cols, None))
    else:
        cur = conn.cursor()
        cur.execute("""select owner, table_name, num_rows from all_tables
                       where regexp_like(table_name, 'EMP|ESTAB|FIRM|CB_', 'i')
                       union all select owner, view_name, null from all_views where regexp_like(view_name, 'EMP|ESTAB|FIRM|CB_', 'i')""")
        cand = [(o, t, n) for o, t, n in cur.fetchall() if o not in SYSTEM_OWNERS][:300]
        for o, t, n in cand:
            cur.execute("select column_name from all_tab_columns where owner = :o and table_name = :t order by column_id", o=o, t=t)
            found.append((f"{o}.{t}", [r[0] for r in cur.fetchall()], n))
    ranked = sorted(((_table_score(t, cols), t, cols, n) for t, cols, n in found), key=lambda x: -x[0][0])
    with open(SCHEMA_FILE, "w", encoding="utf-8") as f:
        f.write("Tables and views in the CBA database that may hold employers (names only, no data).\n")
        f.write("Send this file if the helper picked the wrong table or columns.\n\n")
        for (score, g), t, cols, n in ranked[:60]:
            f.write(f"{t}  (rows: {n if n is not None else '?'}, score {score})\n    {', '.join(cols)}\n\n")
    if not ranked or ranked[0][0][0] < 80:
        raise DbProblem(f"Couldn't tell which table holds the employers. The tables found are listed in {SCHEMA_FILE}: send that file to set it up.")
    (score, g), table, cols, n = ranked[0]
    mp = {"table": table, "columns": {k: v for k, v in g.items() if k != "address"}, "address": g["address"],
          "note": "Guessed by the helper. Edit 'columns' (or put a full SELECT in 'sql', with columns named "
                  "main_code, sub_code, name, region, city, address, status, reg_date, ips) and restart the helper."}
    json.dump(mp, open(MAP_FILE, "w", encoding="utf-8"), indent=1)
    log(f"Employers table: {table}")
    for k in ("name", "main_code", "sub_code", "region", "city", "status", "reg_date", "ips", "business", "phone"):
        log(f"   {k:10} <- {mp['columns'].get(k, '(not found)')}")
    log(f"   {'address':10} <- {', '.join(mp['address']) or '(not found)'}")
    return mp


def load_map():
    if not os.path.exists(MAP_FILE):
        raise DbProblem("The CBA database isn't set up on this PC. Run start_helper.bat --db.")
    return json.load(open(MAP_FILE, encoding="utf-8"))


def select_sql(mp, sqlite=False):
    if mp.get("sql"):
        return mp["sql"]
    q = (lambda c: f'"{c}"') if sqlite else (lambda c: c)
    parts = []
    for k in ("main_code", "sub_code", "name", "region", "city", "status", "reg_date", "ips", "business", "phone"):
        c = mp["columns"].get(k)
        parts.append(f"{q(c)} as {k}" if c else f"null as {k}")
    addr = mp.get("address") or []
    if addr:
        parts.append(" || ' ' || ".join(f"coalesce({q(c)}, '')" for c in addr) + " as address")
    else:
        parts.append("null as address")
    return f"select {', '.join(parts)} from {mp['table']}"


# ---------------------------------------------------------------------------------------------- reading
def _text(v):
    if v is None:
        return ""
    if isinstance(v, (dt.datetime, dt.date)):
        return v.strftime("%Y-%m-%d")
    if isinstance(v, (int,)) or (isinstance(v, (float, decimal.Decimal)) and float(v).is_integer()):
        return str(int(v))
    if hasattr(v, "read"):  # CLOB
        v = v.read()
    return re.sub(r"\s+", " ", str(v)).strip()


def _status(v):
    s = _text(v)
    u = s.upper()
    if u in ("A", "Y", "1", "ACTIVE", "ACT"):
        return "Active"
    if u in ("N", "0", "I", "INACTIVE", "INACT"):
        return "Inactive"
    return s.title() if s.isupper() else s


def _int(v):
    try:
        return int(float(str(v).replace(",", "")))
    except (TypeError, ValueError):
        return None


def read_all(conn=None, mp=None, log=print):
    """Every employer in CBA, as dicts. Rows without a code are skipped."""
    conn = conn or connect()
    mp = mp or load_map()
    sql = select_sql(mp, sqlite=is_sqlite(conn))
    cur = conn.cursor()
    if not is_sqlite(conn):
        cur.arraysize = 5000
        cur.prefetchrows = 5001
    cur.execute(sql)
    names = [d[0].lower() for d in cur.description]
    out, seen = [], set()
    while True:
        chunk = cur.fetchmany(5000)
        if not chunk:
            break
        for row in chunk:
            r = dict(zip(names, row))
            main = _text(r.get("main_code"))
            if not main:
                continue
            sub = _text(r.get("sub_code"))
            if (main, sub) in seen:
                continue
            seen.add((main, sub))
            e = {"mainCode": main, "subCode": sub, "name": _text(r.get("name")), "region": _text(r.get("region")), "city": _text(r.get("city")),
                 "address": _text(r.get("address")), "status": _status(r.get("status")), "regDate": _text(r.get("reg_date")), "ips": _int(r.get("ips")),
                 "extra": {k: v for k, v in (("Business", _text(r.get("business"))), ("Phone", _text(r.get("phone")))) if v}}
            e["hash"] = hashlib.sha1(json.dumps([e[k] for k in ("name", "region", "city", "address", "status", "regDate", "ips", "extra")],
                                                sort_keys=True).encode()).hexdigest()[:20]
            out.append(e)
    return out


# ---------------------------------------------------------------------------------------------- this PC's copy
class Cache:
    def __init__(self, path=CACHE_FILE):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.execute("create table if not exists emp (main text, sub text, name text, region text, city text, address text, status text, "
                        "reg_date text, ips integer, extra text, hash text, primary key (main, sub))")
        self.db.execute("create table if not exists meta (k text primary key, v text)")
        self._rows = None

    def meta(self, k, default=None):
        r = self.db.execute("select v from meta where k = ?", (k,)).fetchone()
        return json.loads(r[0]) if r else default

    def set_meta(self, k, v):
        self.db.execute("insert or replace into meta (k, v) values (?, ?)", (k, json.dumps(v)))
        self.db.commit()

    def hashes(self):
        return {(m, s): h for m, s, h in self.db.execute("select main, sub, hash from emp")}

    def count(self):
        return self.db.execute("select count(*) from emp").fetchone()[0]

    def replace(self, rows):
        with self.db:
            self.db.execute("delete from emp")
            self.db.executemany("insert into emp values (?,?,?,?,?,?,?,?,?,?,?)",
                                [(r["mainCode"], r["subCode"], r["name"], r["region"], r["city"], r["address"], r["status"], r["regDate"],
                                  r["ips"], json.dumps(r["extra"]), r["hash"]) for r in rows])
        self._rows = None

    def rows(self):
        if self._rows is None:
            self._rows = [dict(zip(("main", "sub", "name", "region", "city", "address", "status", "reg_date", "ips"), r))
                          for r in self.db.execute("select main, sub, name, region, city, address, status, reg_date, ips from emp")]
        return self._rows

    def usable(self, days=14):
        at = self.meta("read_at")
        return bool(at) and self.count() > 0 and (dt.datetime.now() - dt.datetime.fromisoformat(at)).days <= days


# ---------------------------------------------------------------------------------------------- matching
class Finder:
    """Looks names up in this PC's copy with the Lead Finder's matcher (same scoring as the live CBA check)."""

    def __init__(self, cache, matcher):
        self.m, self.rows = matcher, cache.rows()
        self.by_code = {}
        self.index = {}
        for i, r in enumerate(self.rows):
            self.by_code.setdefault(r["main"], []).append(i)
            for w in set(self.m.tokens(r["name"])):
                if len(w) >= 3 and w not in self.m.generic:
                    self.index.setdefault(w, []).append(i)
        self.words = list(self.index)

    def candidates(self, name, limit=400):
        want = set()
        for n in [name] + self.m.aliases_for(name):
            want |= set(self.m.distinct(n))
        hits = {}
        for w in want:
            keys = [w] if w in self.index else difflib.get_close_matches(w, self.words, n=3, cutoff=0.88) if len(w) >= 5 else []
            for k in keys:
                for i in self.index.get(k, [])[:5000]:
                    hits[i] = hits.get(i, 0) + 1
        return [i for i, _ in sorted(hits.items(), key=lambda x: -x[1])[:limit]]

    def best(self, name, address="", code="", limit=5, matcher=None):
        m = matcher or self.m
        if code:
            c = re.sub(r"\s", "", code)
            m, _, s = c.partition("/") if "/" in c else c.partition("-")
            ids = [i for i in self.by_code.get(m, []) if not s or self.rows[i]["sub"] == s]
            if ids:
                return [dict(self.rows[i], score=1.0, addr=cbamod.addr_overlap(address, f"{self.rows[i]['address']} {self.rows[i]['city']}")) for i in ids][:limit]
        out = []
        for i in self.candidates(name):
            r = self.rows[i]
            s = m.best_score(name, r["name"])
            if s >= 0.3:
                out.append(dict(r, score=s, addr=cbamod.addr_overlap(address, f"{r['address']} {r['city']}")))
        out.sort(key=lambda r: (-r["score"], -r["addr"], "lahore" not in r["region"].lower()))
        return out[:limit]


def strong(r):
    return r["score"] >= cbamod.MATCH or (r["score"] >= 0.75 and r["addr"] >= 0.5)


def check_local(finder, name, address="", read_at="", matcher=None):
    """A CBA check answered from this PC's copy, in the same shape as cbamod.check."""
    found = finder.best(name, address, limit=8, matcher=matcher)
    good = [r for r in found if r["score"] >= cbamod.POSSIBLE][:3]
    near = [r for r in found if r not in good][:4]
    matches = [{"name": r["name"], "main_code": r["main"], "sub_code": r["sub"], "region": r["region"], "status": r["status"],
                "eobi_address": ", ".join(x for x in (r["address"], r["city"]) if x), "reg_date": r["reg_date"],
                "ips_current": r["ips"] if r["ips"] is not None else "", "score": r["score"], "addr": r["addr"]} for r in good]
    res = {"searched": f"EOBI directory copy on the office PC (read from CBA {read_at[:16].replace('T', ' ')})",
           "matches": matches, "near": "; ".join(f"{r['name']} [{r['main']}, {r['region']}]" for r in near)}
    res["status"] = cbamod.status_of(matches)
    return res
