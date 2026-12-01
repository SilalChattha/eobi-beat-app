"""
Optional: company size from LinkedIn (size band + number of people listing the company as employer).

Uses the lead finder's own browser profile. You sign in to LinkedIn once yourself (Sign in button in the
app, or `python run.py --linkedin-signin`); the tool never types a password. Lookups are slow on purpose
(a few seconds each) so the account is not flagged.
"""
import re
import time

LOGIN = "https://www.linkedin.com/login"

LOOKUP_JS = r"""
async (name) => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const STOP = new Set(['pvt','private','ltd','limited','smc','inc','llc','llp','the','pakistan','lahore','pk',
                        'technologies','technology','solutions','software','tech','services','global','group','company','bpo']);
  const norm = s => s.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w));
  const sim = (a, b) => { const A = norm(a), B = norm(b); if (!A.length || !B.length) return 0;
                          const j = B.join(''); return A.filter(w => B.includes(w) || (w.length >= 5 && j.includes(w))).length / A.length; };
  const text = h => h.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ')
                     .replace(/<[^>]+>/g, '\n').replace(/&amp;/g, '&').replace(/\n\s*\n+/g, '\n');
  const parse = h => { const t = text(h); const g = re => (t.match(re) || [])[1] || '';
    return {title: ((h.match(/<title>([^<]*)<\/title>/) || [])[1] || '').replace(/^\(\d+\)\s*/, '').replace(/: About \| LinkedIn$/, ''),
            size: g(/([\d,]+-[\d,]+|[\d,]+\+) employees/), members: g(/([\d,]+) associated members?/),
            hq: g(/Headquarters\n([^\n]+)/).trim(), industry: g(/Industry\n([^\n]+)/).trim()}; };
  const resp = await fetch('/search/results/companies/?keywords=' + encodeURIComponent(name), {credentials: 'include'});
  const sh = await resp.text();
  const slugs = [...new Set([...sh.matchAll(/linkedin\.com\/company\/([a-z0-9\-_%]+)\//gi)].map(m => m[1]))]
                  .filter(s => s !== 'setup' && !/^\d+$/.test(s)).slice(0, 3);
  if (/\/(login|authwall|checkpoint|uas\/login)/.test(resp.url) || (!slugs.length && /authwall/.test(sh)))
    return {error: 'signed out'};
  const cands = [];
  for (const s of slugs) {
    await sleep(1200);
    const p = parse(await (await fetch('/company/' + s + '/about/', {credentials: 'include'})).text());
    p.slug = s; p.sim = sim(name, p.title); cands.push(p);
    if (p.sim >= 0.99) break;
  }
  cands.sort((a, b) => b.sim - a.sim);
  return cands[0] || {};
}
"""


def signed_in(ctx):
    return any(c["name"] == "li_at" for c in ctx.cookies("https://www.linkedin.com"))


def sign_in(ctx, log=print, wait_s=300):
    """Open LinkedIn's sign-in page in the (visible) browser and wait for the user to sign in."""
    page = ctx.new_page()
    page.goto(LOGIN)
    log("Sign in to LinkedIn in the browser window that opened (waiting up to 5 minutes) ...")
    for _ in range(wait_s // 3):
        if signed_in(ctx):
            log("LinkedIn: signed in.")
            page.close()
            return True
        time.sleep(3)
        if page.is_closed():
            break
    return signed_in(ctx)


class LinkedIn:
    def __init__(self, ctx, log=print):
        self.ctx, self.log = ctx, log
        self.page = None

    def ready(self):
        if not signed_in(self.ctx):
            return False
        self.page = self.ctx.new_page()
        self.page.goto("https://www.linkedin.com/feed/", wait_until="domcontentloaded")
        return "login" not in self.page.url and "authwall" not in self.page.url

    def lookup(self, name):
        q = re.split(r"\s+[|\-–]\s+|\s*\|\s*", name)[0]
        q = re.sub(r"\((?:pvt|private|smc)[^)]*\)|\b(pvt|ltd|private|limited)\b\.?", " ", q, flags=re.I).strip()
        try:
            r = self.page.evaluate(LOOKUP_JS, q) or {}
        except Exception as e:
            return {"error": str(e)[:100]}
        time.sleep(1.5)
        if r.get("error"):
            return r
        r["url"] = f"https://www.linkedin.com/company/{r['slug']}/" if r.get("slug") else ""
        r["confident"] = r.get("sim", 0) >= 0.99
        return r
