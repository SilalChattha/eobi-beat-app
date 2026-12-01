"""
Google Maps reader (Playwright + the Chrome or Edge already installed on the PC).

How it stays reliable:
- relies on stable page features (the results "feed", /maps/place/ links, data-item-id fields on a place
  page) instead of Google's generated class names;
- scrolls the results list with real mouse-wheel events (setting scrollTop does not load more results);
- Google stops at about 120 results per search, so a crowded area is split into four smaller tiles and
  searched again (recursively), and every place is de-duplicated by its Google place id;
- each place's own page is opened for the full address, phone, website and "permanently closed" status;
- handles the cookie-consent page, a jump straight to a single place, and stops with a clear message if
  Google shows its "unusual traffic" check (run with headed=True to solve it by hand);
- polite pacing, retries with back-off, and a cache of place pages so repeat runs are fast.
"""
import json
import os
import random
import time
from urllib.parse import quote_plus

from . import geo

CAP = 100            # a search returning this many results is treated as "cut off" -> split the area
MODES = {"quick": (10 ** 6, 0), "standard": (700, 1), "thorough": (450, 2)}  # tile radius (m), max splits
PAUSE = (1.0, 2.0)   # seconds between page loads (random within range)

CARD_JS = r"""
() => {
  const PUA = /[-]/g;
  const out = [];
  const feed = document.querySelector('div[role="feed"]');
  if (!feed) return out;
  for (const a of feed.querySelectorAll('a[href*="/maps/place/"]')) {
    let card = a;
    while (card.parentElement && card.parentElement !== feed && card.parentElement.parentElement !== feed) card = card.parentElement;
    const lines = card.innerText.split('\n').map(s => s.replace(PUA, '').trim()).filter(Boolean);
    const o = {name: a.getAttribute('aria-label') || lines[0] || '', url: a.href, rating: '', reviews: 0,
               category: '', address: '', phone: '', website: '', closed: ''};
    for (const l of lines) {
      let m = l.match(/^(\d[.,]\d)\s*\(([\d,.]+)\)/);
      if (m && !o.rating) { o.rating = m[1]; o.reviews = parseInt(m[2].replace(/[,.]/g, '')); continue; }
      m = l.match(/^(\d[.,]\d)$/);
      if (m && !o.rating) { o.rating = m[1]; continue; }
      if (/permanently closed/i.test(l)) o.closed = 'Permanently closed';
      else if (/temporarily closed/i.test(l)) o.closed = 'Temporarily closed';
      if (!o.category && l.includes('·') && !/^(open|closed|opens|closes|temporarily|permanently)\b/i.test(l)) {
        const parts = l.split('·').map(s => s.trim()).filter(Boolean);
        o.category = parts[0] || ''; o.address = parts.slice(1).join(', ');
      }
      const ph = l.match(/(\+\d[\d\s-]{8,}\d|\b0\d{2,4}[\s-]?\d{6,8}\b)/);
      if (ph && !o.phone) o.phone = ph[1];
    }
    const w = card.querySelector('a[data-value="Website"], a[aria-label^="Visit"][href^="http"]');
    if (w) o.website = w.href;
    out.push(o);
  }
  return out;
}
"""

DETAIL_JS = r"""
() => {
  const PUA = /[-]/g;
  const main = document.querySelector('div[role="main"]') || document.body;
  const lab = sel => { const e = main.querySelector(sel); return e ? (e.getAttribute('aria-label') || e.innerText || '').replace(PUA, '').trim() : ''; };
  const strip = (s, p) => s.replace(p, '').trim();
  const h1 = main.querySelector('h1');
  const text = (main.innerText || '').replace(PUA, '');
  let rating = '', reviews = 0;
  const rl = [...main.querySelectorAll('[aria-label]')].map(e => e.getAttribute('aria-label'));
  for (const t of rl) { const m = t.match(/^([\d,.]+)\s+reviews?$/i); if (m) { reviews = parseInt(m[1].replace(/[,.]/g, '')); break; } }
  const mr = text.match(/\n(\d[.,]\d)\s*\n?\s*\(([\d,.]+)\)/);
  if (mr) { rating = mr[1]; if (!reviews) reviews = parseInt(mr[2].replace(/[,.]/g, '')); }
  else { const m2 = text.match(/\n(\d[.,]\d)\n/); if (m2) rating = m2[1]; }
  const phoneEl = main.querySelector('[data-item-id^="phone:tel:"]');
  const web = main.querySelector('a[data-item-id="authority"]');
  const cat = main.querySelector('button[jsaction*="category"]');
  const loc = text.match(/Located in:\s*([^\n]+)/);
  return {
    name: h1 ? h1.innerText.trim() : '',
    category: cat ? cat.innerText.trim() : '',
    address: strip(lab('[data-item-id="address"]'), /^Address:\s*/i),
    phone: phoneEl ? strip((phoneEl.getAttribute('aria-label') || ''), /^Phone:\s*/i) : '',
    website: web ? web.href : '',
    plus_code: strip(lab('[data-item-id="oloc"]'), /^Plus code:\s*/i),
    located_in: loc ? loc[1].trim() : '',
    rating, reviews,
    closed: /Permanently closed/i.test(text) ? 'Permanently closed' : (/Temporarily closed/i.test(text) ? 'Temporarily closed' : ''),
  };
}
"""


class Blocked(RuntimeError):
    """Google is showing its 'unusual traffic' / CAPTCHA page."""


class Stopped(RuntimeError):
    """The user pressed Stop."""


class MapsReader:
    def __init__(self, profile_dir, cache_file=None, headed=False, log=print, should_stop=lambda: False):
        self.profile_dir, self.headed, self.log, self.should_stop = profile_dir, headed, log, should_stop
        self.cache_file = cache_file
        self.cache = {}
        if cache_file and os.path.exists(cache_file):
            try:
                self.cache = json.load(open(cache_file, encoding="utf-8"))
            except ValueError:
                self.cache = {}
        self._pw = self.ctx = self.page = None

    # ------------------------------------------------------------------ browser
    def __enter__(self):
        from playwright.sync_api import sync_playwright
        self._pw = sync_playwright().start()
        chromium = self._pw.chromium
        last = None
        for channel in ("chrome", "msedge", None):  # installed Chrome, then Edge, then Playwright's own
            try:
                version = self._version(chromium, channel)
                ua = (f"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
                      f"Chrome/{version.split('.')[0]}.0.0.0 Safari/537.36")
                kw = dict(headless=not self.headed, locale="en-US", user_agent=ua,
                          viewport={"width": 1400, "height": 900},
                          args=["--disable-blink-features=AutomationControlled"])
                if channel:
                    kw["channel"] = channel
                self.ctx = chromium.launch_persistent_context(self.profile_dir, **kw)
                break
            except Exception as e:  # browser missing or profile in use
                last = e
        if not self.ctx:
            raise RuntimeError(f"Could not start Chrome/Edge: {last}")
        self.ctx.set_default_timeout(30000)
        self.page = self.ctx.pages[0] if self.ctx.pages else self.ctx.new_page()
        return self

    @staticmethod
    def _version(chromium, channel):
        b = chromium.launch(channel=channel, headless=True) if channel else chromium.launch(headless=True)
        v = b.version
        b.close()
        return v

    def __exit__(self, *exc):
        self.save_cache()
        try:
            if self.ctx:
                self.ctx.close()
        finally:
            if self._pw:
                self._pw.stop()

    def save_cache(self):
        if self.cache_file:
            tmp = self.cache_file + ".tmp"
            json.dump(self.cache, open(tmp, "w", encoding="utf-8"), ensure_ascii=False)
            os.replace(tmp, self.cache_file)

    # ------------------------------------------------------------------ helpers
    def _pause(self):
        time.sleep(random.uniform(*PAUSE))

    def _check_stop(self):
        if self.should_stop():
            raise Stopped("Stopped by user")

    def _goto(self, url):
        for attempt in range(3):
            self._check_stop()
            try:
                self.page.goto(url, wait_until="domcontentloaded", timeout=45000)
                self._handle_interstitials()
                return
            except Blocked:
                raise
            except Exception as e:
                if attempt == 2:
                    raise
                self.log(f"   page load failed ({type(e).__name__}), retrying ...")
                time.sleep(3 * (attempt + 1))

    def _handle_interstitials(self):
        url = self.page.url
        if "consent.google" in url:
            for label in ("Reject all", "Accept all", "I agree"):
                btn = self.page.get_by_role("button", name=label)
                if btn.count():
                    btn.first.click()
                    self.page.wait_for_load_state("domcontentloaded")
                    break
        if "/sorry/" in self.page.url or self.page.locator("text=/unusual traffic/i").count():
            if not self.headed:
                raise Blocked("Google is asking to confirm you are not a robot. Run again with the browser "
                              "window shown (headed) and solve the check, or wait an hour.")
            self.log("   Google is asking for a robot check - solve it in the browser window (waiting up to 5 min)")
            for _ in range(60):
                time.sleep(5)
                if "/sorry/" not in self.page.url:
                    return
            raise Blocked("Robot check was not completed")

    # ------------------------------------------------------------------ search
    def search(self, query, center, zoom, max_scrolls=40):
        """One Google Maps search at a given map view. Returns the cards in the results list."""
        url = f"https://www.google.com/maps/search/{quote_plus(query)}/@{center[0]:.6f},{center[1]:.6f},{zoom}z?hl=en"
        self._goto(url)
        page = self.page
        try:
            page.wait_for_selector('div[role="feed"], h1', timeout=20000)
        except Exception:
            if page.locator("text=/can't find|did not match/i").count():
                return []
            raise
        if not page.locator('div[role="feed"]').count():
            try:  # the heading can appear a moment before the results list
                page.wait_for_selector('div[role="feed"]', timeout=4000)
            except Exception:
                pass
        if not page.locator('div[role="feed"]').count():  # Google jumped straight to one place
            if "/maps/place/" in page.url:
                d = page.evaluate(DETAIL_JS)
                d["url"] = page.url
                return [d]
            return []
        feed = page.locator('div[role="feed"]').first
        last, same = -1, 0
        for _ in range(max_scrolls):
            self._check_stop()
            box = feed.bounding_box()
            if box:
                page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] * 0.7)
            page.mouse.wheel(0, 4000)
            time.sleep(1.0)
            n = page.locator('div[role="feed"] a[href*="/maps/place/"]').count()
            if page.locator("text=/reached the end of the list/i").count():
                break
            same = same + 1 if n == last else 0
            last = n
            if same >= 4:
                break
        cards = page.evaluate(CARD_JS)
        for c in cards:
            c["place_id"] = geo.place_id(c["url"])
            c["coords"] = geo.place_coords(c["url"])
        return [c for c in cards if c["place_id"]]

    def search_area(self, query, center, radius_m, depth=0, max_depth=2):
        """Search a circle; split into quadrants while Google's result list is cut off."""
        zoom = geo.zoom_for_radius(center[0], radius_m)
        res = self.search(query, center, zoom)
        self._pause()
        inside = sum(1 for r in res if r.get("coords") and geo.distance_m(center, r["coords"]) <= radius_m)
        tag = "  " * depth
        self.log(f"   {tag}'{query}' @ {radius_m:,.0f} m (zoom {zoom}): {len(res)} results, {inside} inside")
        # A full list may be cut off: split it to see what it hid (tested in Gulberg: ~20% more matching
        # places). But when hardly any of the list lies inside the tile, Google is padding it with
        # far-away places because there is little nearby, so splitting finds nothing new. Below ~400 m
        # the map is already at street zoom and smaller tiles return the same list.
        need = 0.15 if depth == 0 else 0.5
        if len(res) >= CAP and depth < max_depth and radius_m >= 400 and inside >= need * len(res):
            for sub_c, sub_r in geo.quadrants(center, radius_m):
                res += self.search_area(query, sub_c, sub_r, depth + 1, max_depth)
        return res

    def collect(self, queries, center, radius_m, mode="standard", progress=None):
        """Every place Google Maps lists for these queries inside the circle (de-duplicated by place id).

        mode: quick    = one search per query, no splitting (fast, misses places in busy areas)
              standard = tiles of at most ~700 m; a cut-off list is split once into four smaller searches
              thorough = tiles of at most ~450 m; split up to twice
        """
        tile_r, depth = MODES[mode]
        tiles = geo.grid(center, radius_m, min(tile_r, radius_m))
        found, done, total = {}, 0, len(tiles) * len(queries)
        if progress:
            progress(0, total, 0)
        for q in queries:
            for t in tiles:
                for r in self.search_area(q, t, min(tile_r, radius_m), max_depth=depth):
                    r.setdefault("queries", [])
                    old = found.setdefault(r["place_id"], r)
                    if q not in old.setdefault("queries", []):
                        old["queries"].append(q)
                done += 1
                if progress:
                    progress(done, total, len(found))
        return list(found.values())

    # ------------------------------------------------------------------ place page
    def details(self, place, max_age_days=30):
        pid = place["place_id"]
        hit = self.cache.get(pid)
        if hit and time.time() - hit.get("_t", 0) < max_age_days * 86400:
            return hit
        url = place["url"].split("?")[0] + "?hl=en"
        self._goto(url)
        try:
            self.page.wait_for_selector("h1", timeout=20000)
            self.page.wait_for_selector('[data-item-id="address"], [data-item-id^="phone"], [data-item-id="authority"]',
                                        timeout=6000)
        except Exception:
            pass  # some places have no address/phone; read what is there
        d = self.page.evaluate(DETAIL_JS)
        d["_t"] = time.time()
        self.cache[pid] = d
        if len(self.cache) % 20 == 0:
            self.save_cache()
        self._pause()
        return d
