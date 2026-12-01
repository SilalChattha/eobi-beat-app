"""Excel workbook and an interactive leads map (HTML) for a finished job."""
import html
import json
from collections import Counter
from datetime import datetime

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from . import sectors as sect

NAVY = "1F4E78"
PRI_FILL = {"A": "C6EFCE", "B": "FFEB9C", "C": "EDEDED"}
STATUS_FILL = {"Not registered": "FCE4D6", "Possible": "FFF2CC", "Registered": "E2EFDA", "CBA not checked": "DDEBF7"}


def status(p):
    c = p.get("cba")
    return c["status"] if c else "CBA not checked"


def bucket(p):
    st = status(p)
    if st in ("Not registered", "CBA not checked"):
        return "lead" if p["priority"] in "AB" else "small"
    if st == "Registered":
        return "registered"
    return "verify"


def counts(rows):
    c = Counter(bucket(r) for r in rows)
    return {"places": len(rows), "leads": c["lead"], "small": c["small"], "verify": c["verify"],
            "registered": c["registered"]}


def maps_link(p):
    return p["url"].split("?")[0] if p.get("url") else ""


def best(p):
    m = (p.get("cba") or {}).get("matches") or []
    return m[0] if m else {}


# ---------------------------------------------------------------------- Excel
BASE_COLS = [
    ("Business", lambda p: p["name"], 34),
    ("Sector", lambda p: sect.get(p["sector"])["label"], 20),
    ("Google category", lambda p: p.get("category", ""), 18),
    ("Address", lambda p: p.get("address", ""), 44),
    ("Phone", lambda p: p.get("phone", ""), 17),
    ("Website", lambda p: p.get("website", ""), 28),
    ("Distance from pin (m)", lambda p: p.get("distance_m", ""), 10),
    ("Google reviews", lambda p: p.get("reviews") or "", 9),
    ("Rating", lambda p: float(p["rating"].replace(",", ".")) if p.get("rating") else "", 7),
]
LI_COLS = [
    ("LinkedIn size", lambda p: (p.get("linkedin") or {}).get("size", "") if (p.get("linkedin") or {}).get("confident") else "", 12),
    ("LinkedIn members", lambda p: (p.get("linkedin") or {}).get("members", "") if (p.get("linkedin") or {}).get("confident") else "", 10),
]
TAIL_COLS = [
    ("Size estimate based on", lambda p: p.get("size_reason", ""), 26),
    ("CBA result", status, 18),
    ("Closest names in CBA (not a match)", lambda p: (p.get("cba") or {}).get("near", ""), 40),
    ("Google Maps", maps_link, 30),
    ("LinkedIn page", lambda p: (p.get("linkedin") or {}).get("url", "") if (p.get("linkedin") or {}).get("confident") else "", 30),
    ("Latitude", lambda p: p["coords"][0], 10),
    ("Longitude", lambda p: p["coords"][1], 10),
]
CBA_COLS = [
    ("CBA result", status, 20),
    ("EOBI name", lambda p: best(p).get("name", ""), 34),
    ("Main code", lambda p: best(p).get("main_code", ""), 11),
    ("Sub code", lambda p: best(p).get("sub_code", ""), 8),
    ("Region", lambda p: best(p).get("region", ""), 14),
    ("EOBI status", lambda p: best(p).get("status", ""), 10),
    ("EOBI address", lambda p: best(p).get("eobi_address", ""), 38),
    ("IPs currently associated", lambda p: best(p).get("ips_current", ""), 10),
    ("Last payment", lambda p: best(p).get("last_pay", ""), 11),
    ("Last payment (PKR)", lambda p: best(p).get("last_amount", ""), 12),
    ("IPs in last payment", lambda p: best(p).get("last_pay_ips", ""), 10),
    ("Name match", lambda p: best(p).get("score", ""), 8),
    ("Address match", lambda p: best(p).get("addr", ""), 8),
]


def _sheet(wb, title, cols, rows, number_first=True, priority=True):
    ws = wb.create_sheet(title)
    cols = ([("#", None, 5)] if number_first else []) + ([("Priority", lambda p: p["priority"], 8)] if priority else []) + cols
    ws.append([c[0] for c in cols])
    for i, p in enumerate(rows, 1):
        ws.append([i if f is None else f(p) for _, f, _ in cols])
    thin = Side(style="thin", color="D9D9D9")
    for c in ws[1]:
        c.font = Font(name="Arial", bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", start_color=NAVY)
        c.alignment = Alignment(wrap_text=True, vertical="center")
    ws.row_dimensions[1].height = 32
    heads = [c[0] for c in cols]
    for row in ws.iter_rows(min_row=2):
        for c in row:
            c.font = Font(name="Arial", size=10)
            c.alignment = Alignment(vertical="top", wrap_text=heads[c.column - 1] in (
                "Business", "Address", "EOBI address", "EOBI name", "Closest names in CBA (not a match)",
                "Size estimate based on"))
            c.border = Border(bottom=thin)
            if isinstance(c.value, str) and c.value.startswith("http"):
                c.hyperlink = c.value
                c.value = "open" if heads[c.column - 1] in ("Google Maps", "LinkedIn page") else c.value
                c.font = Font(name="Arial", size=10, color="0563C1", underline="single")
        if priority:
            pc = row[heads.index("Priority")]
            pc.fill = PatternFill("solid", start_color=PRI_FILL.get(pc.value, "FFFFFF"))
            pc.alignment = Alignment(horizontal="center", vertical="top")
        if "CBA result" in heads:
            sc = row[heads.index("CBA result")]
            key = next((k for k in STATUS_FILL if str(sc.value).startswith(k)), None)
            if key:
                sc.fill = PatternFill("solid", start_color=STATUS_FILL[key])
    for i, (_, _, w) in enumerate(cols, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    for h in ("Last payment (PKR)", "IPs currently associated", "Google reviews"):
        if h in heads:
            for c in ws.iter_cols(min_col=heads.index(h) + 1, max_col=heads.index(h) + 1, min_row=2):
                for cell in c:
                    cell.number_format = "#,##0"
    ws.freeze_panes = ws.cell(row=2, column=heads.index("Business") + 2)
    ws.auto_filter.ref = ws.dimensions
    return ws


def excel(rows, job, path):
    p = job.params
    use_li = p.get("linkedin")
    order = {"A": 0, "B": 1, "C": 2}
    size_key = lambda r: (order[r["priority"]], -int(str((r.get("linkedin") or {}).get("members") or 0).replace(",", "") or 0),
                          -(r.get("reviews") or 0))
    by = {b: sorted([r for r in rows if bucket(r) == b], key=size_key) for b in ("lead", "small", "verify", "registered")}
    lead_cols = BASE_COLS + (LI_COLS if use_li else []) + TAIL_COLS

    wb = Workbook()
    ws = wb.active
    ws.title = "Summary"
    checked = any(r.get("cba") for r in rows)
    lat, lng = p["center"]
    lines = [
        (f"EOBI lead finder – {job.state['label']}", "title"),
        ("", None),
        (f"Area: {p['radius']:,.0f} m around {lat:.5f}, {lng:.5f}", None),
        (f"https://www.google.com/maps/search/?api=1&query={lat},{lng}", "link"),
        ("Sectors: " + ", ".join(sect.get(s)["label"] for s in p["sectors"]), None),
        (f"Search depth: {p['mode']}   ·   Run on {datetime.now():%d %B %Y %H:%M}", None),
        (f"Files saved in: {job.dir}", None),
        ("", None),
    ]
    if not checked and p.get("cba"):
        lines.append(("CBA was NOT reachable when this ran, so nothing has been checked for registration yet. "
                      "Open the job on the EOBI network and press 'Check CBA again'.", "warn"))
        lines.append(("", None))
    for text, kind in lines:
        ws.append([text])
        c = ws.cell(row=ws.max_row, column=1)
        c.font = Font(name="Arial", size=16 if kind == "title" else 10, bold=kind in ("title", "warn"),
                      color="C00000" if kind == "warn" else ("0563C1" if kind == "link" else "000000"),
                      underline="single" if kind == "link" else None)
        if kind == "link":
            c.hyperlink = text
        c.alignment = Alignment(wrap_text=True, vertical="top")

    ws.append(["Sector", "Leads – likely 50+ staff", "Smaller / size unknown", "Check – possible match",
               "Already registered", "Total"])
    hr = ws.max_row
    for c in ws[hr]:
        c.font = Font(name="Arial", bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", start_color=NAVY)
        c.alignment = Alignment(wrap_text=True, vertical="center")
    for s in p["sectors"]:
        rs = [r for r in rows if r["sector"] == s]
        cnt = Counter(bucket(r) for r in rs)
        ws.append([sect.get(s)["label"], cnt["lead"], cnt["small"], cnt["verify"], cnt["registered"], len(rs)])
    cnt = Counter(bucket(r) for r in rows)
    ws.append(["Total", cnt["lead"], cnt["small"], cnt["verify"], cnt["registered"], len(rows)])
    for row in ws.iter_rows(min_row=hr + 1, max_row=ws.max_row):
        for c in row:
            c.font = Font(name="Arial", size=10, bold=row[0].value == "Total")
    ws.append([])
    notes = [
        ("How to read this", True),
        ("Leads = not found in CBA under any similar name (in any region) and likely to have 50 or more staff. "
         "A business registered under another legal name (company or owner's name) would not be found, so confirm "
         "the legal name on the survey visit, and add it to data\\aliases.json for next time.", False),
        ("Priority A = very likely 50+ staff, B = probably 50+, C = small or no size signal. The estimate uses "
         "LinkedIn (where looked up) and the number of Google reviews, with sector-specific thresholds in "
         "leadfinder\\sectors.py. Treat it as a guide, not a headcount.", False),
        ("'Check – possible match' = a similar name exists in CBA, or the business is registered in another region "
         "or as closed; compare the EOBI name and address before acting.", False),
        ("Source: Google Maps listings inside the circle (names, categories, addresses, phones as published by "
         "the businesses), checked read-only against CBA 'Query By Employer Name'.", False),
    ]
    for text, bold in notes:
        ws.append([text])
        c = ws.cell(row=ws.max_row, column=1)
        c.font = Font(name="Arial", size=11 if bold else 10, bold=bold)
        c.alignment = Alignment(wrap_text=True, vertical="top")
        if not bold:
            ws.merge_cells(start_row=ws.max_row, start_column=1, end_row=ws.max_row, end_column=6)
            ws.row_dimensions[ws.max_row].height = 42
    for col, w in zip("ABCDEF", (34, 16, 16, 16, 16, 10)):
        ws.column_dimensions[col].width = w

    _sheet(wb, "Leads – likely 50+", lead_cols, by["lead"])
    _sheet(wb, "Smaller or size unknown", lead_cols, by["small"])
    _sheet(wb, "Check – possible match", BASE_COLS[:5] + CBA_COLS + [TAIL_COLS[3]], by["verify"], priority=False)
    _sheet(wb, "Already registered", BASE_COLS[:5] + CBA_COLS + [TAIL_COLS[3]],
           sorted(by["registered"], key=lambda r: r["name"].lower()), priority=False)
    wb.save(path)
    return path


# ---------------------------------------------------------------------- map
MAP_HTML = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Leads map</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>
:root{--bg:#f6f7f9;--panel:#fff;--ink:#1d2330;--muted:#5b6475;--line:#e3e6eb}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#12151b;--panel:#1b1f27;--ink:#e8ebf1;--muted:#a2abbb;--line:#2b313c}}
:root[data-theme="dark"]{--bg:#12151b;--panel:#1b1f27;--ink:#e8ebf1;--muted:#a2abbb;--line:#2b313c}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,Segoe UI,Arial,sans-serif}
#map{position:absolute;inset:0}
.panel{position:absolute;z-index:1000;top:12px;left:12px;max-width:min(340px,calc(100% - 24px));background:var(--panel);
 border:1px solid var(--line);border-radius:12px;padding:14px 16px;box-shadow:0 6px 24px rgba(0,0,0,.15)}
.panel h1{font-size:17px;margin:0 0 4px}.panel p{margin:0 0 10px;color:var(--muted);font-size:13px}
.panel label{display:flex;align-items:center;gap:10px;min-height:36px;cursor:pointer}
.dot{width:14px;height:14px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.25);flex:none}
.warn{margin:-4px 0 10px;padding:8px 10px;border-radius:8px;background:#fff4e5;color:#8a4b00;font-size:13px}
.leaflet-popup-content{font:14px/1.45 system-ui,Segoe UI,Arial,sans-serif;min-width:220px}
.leaflet-popup-content b{font-size:15px}.pop small{color:#5b6475}
</style></head><body>
<div id="map"></div>
<div class="panel"><h1>__TITLE__</h1><p>__SUB__</p>__WARN__<div id="legend"></div></div>
<script>
const DATA = __DATA__, CENTER = __CENTER__, RADIUS = __RADIUS__;
const KINDS = {leadA:["Lead – priority A","#d62728"], leadB:["Lead – priority B","#ff7f0e"], small:["Smaller / size unknown","#8c8c8c"],
               verify:["Check – possible match","#7b4fd6"], registered:["Already registered","#2ca02c"]};
const map = L.map('map').setView(CENTER, 15);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '&copy; OpenStreetMap'}).addTo(map);
L.circle(CENTER, {radius: RADIUS, color: '#1f4e78', weight: 2, fillOpacity: .04}).addTo(map);
L.marker(CENTER, {title: 'Search pin'}).addTo(map);
const groups = {};
for (const k in KINDS) groups[k] = L.layerGroup().addTo(map);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
for (const d of DATA) {
  const [label, color] = KINDS[d.kind];
  const m = L.circleMarker(d.ll, {radius: d.kind.startsWith('lead') ? 8 : 6, color: '#fff', weight: 2, fillColor: color, fillOpacity: .95});
  m.bindPopup(`<div class="pop"><b>${esc(d.name)}</b><br><small>${esc(d.sector)} · ${esc(d.category)}</small><br>
    ${esc(d.address)}<br>${d.phone ? esc(d.phone) + '<br>' : ''}${d.reviews ? d.reviews + ' Google reviews<br>' : ''}
    <b style="color:${color}">${esc(label)}</b>${d.cba ? '<br><small>' + esc(d.cba) + '</small>' : ''}<br>
    <a href="${esc(d.url)}" target="_blank" rel="noopener">Open in Google Maps</a></div>`);
  m.addTo(groups[d.kind]);
}
const lg = document.getElementById('legend');
for (const k in KINDS) {
  const n = DATA.filter(d => d.kind === k).length;
  const row = document.createElement('label');
  row.innerHTML = `<input type="checkbox" checked><span class="dot" style="background:${KINDS[k][1]}"></span>${KINDS[k][0]} (${n})`;
  row.querySelector('input').onchange = e => e.target.checked ? groups[k].addTo(map) : map.removeLayer(groups[k]);
  lg.appendChild(row);
}
map.fitBounds(L.circle(CENTER, {radius: RADIUS}).addTo(map).getBounds(), {padding: [20, 20]});
</script></body></html>"""


def leads_map(rows, job, path):
    data = []
    for r in rows:
        b = bucket(r)
        kind = ("leadA" if r["priority"] == "A" else "leadB") if b == "lead" else b
        m = best(r)
        data.append({"ll": r["coords"], "name": r["name"], "sector": sect.get(r["sector"])["label"],
                     "category": r.get("category", ""), "address": r.get("address", ""), "phone": r.get("phone", ""),
                     "reviews": r.get("reviews") or 0, "url": maps_link(r), "kind": kind,
                     "cba": f"{status(r)}" + (f": {m['name']} [{m['main_code']}, {m['region']}]" if m else "")})
    p = job.params
    page = (MAP_HTML.replace("__TITLE__", html.escape(job.state["label"]))
            .replace("__SUB__", html.escape(f"{len(rows)} places within {p['radius']:,.0f} m · "
                                            + ", ".join(sect.get(s)["label"] for s in p["sectors"])))
            .replace("__DATA__", json.dumps(data, ensure_ascii=False).replace("</", "<\\/"))
            .replace("__CENTER__", json.dumps(p["center"])).replace("__RADIUS__", str(float(p["radius"])))
            .replace("__WARN__", "" if all(r.get("cba") for r in rows) else
                     '<div class="warn">Registration has not been checked in CBA yet for some places, so '
                     '"lead" here only means size.</div>'))
    open(path, "w", encoding="utf-8").write(page)
    return path
