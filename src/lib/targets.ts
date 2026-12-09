/**
 * High-value targets: rank and filter businesses by ANY column of the uploaded sheet.
 *
 * Each list keeps its sheet's own columns (stored as text in leads.extra, keyed per list). Columns are matched
 * across lists by their heading, so a "Est. IPs - Best" column works in every list that has one. Whether a column
 * holds numbers, a few options (High / Medium / Low) or free text is worked out from the values themselves.
 */

export type FieldDefLite = { key: string; label: string };
export type Column = {
  id: string;          // normalised heading, e.g. "est. ips - best"
  label: string;       // heading as written in the sheet
  kind: "number" | "choice" | "text";
  filled: number;      // businesses with a value
  min?: number; max?: number;               // number columns
  options?: { value: string; count: number }[]; // choice columns, most common first
};
export type Rule = { col: string; min?: number | null; max?: number | null; values?: string[]; text?: string };
export type Targets = { on: boolean; rank: string | null; rules: Rule[] };
export const NO_TARGETS: Targets = { on: false, rank: null, rules: [] };

export const colId = (label: string) => label.trim().toLowerCase().replace(/\s+/g, " ");

/** Columns that are always there, whatever the sheet. */
const BUILT_IN: { id: string; label: string; get: (l: TargetLead) => string }[] = [
  { id: "__ips", label: "Insured persons (IPs)", get: (l) => (l.insuredPersons == null ? "" : String(l.insuredPersons)) },
];

export type TargetLead = { id: number; campaignId: number | null; extra: Record<string, string>; insuredPersons: number | null };

/** "1,250" → 1250, "4.4" → 4.4, "" / "n/a" / "5-15" → null */
export function num(v: string | undefined): number | null {
  if (v == null) return null;
  const s = String(v).replace(/,/g, "").trim();
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** A function that reads any column (by id) for a business. */
export function reader(defsByCampaign: Record<number, FieldDefLite[]>) {
  const keyOf = new Map<number, Map<string, string>>();
  for (const [c, defs] of Object.entries(defsByCampaign)) keyOf.set(Number(c), new Map(defs.map((d) => [colId(d.label), d.key])));
  return (l: TargetLead, col: string): string => {
    const b = BUILT_IN.find((x) => x.id === col);
    if (b) return b.get(l);
    const key = l.campaignId != null ? keyOf.get(l.campaignId)?.get(col) : undefined;
    return key ? String(l.extra?.[key] ?? "").trim() : "";
  };
}

/** Every column across these businesses' lists, with what kind of values it holds. */
export function columns(leads: TargetLead[], defsByCampaign: Record<number, FieldDefLite[]>): Column[] {
  const read = reader(defsByCampaign);
  const labels = new Map<string, string>();
  for (const b of BUILT_IN) labels.set(b.id, b.label);
  const used = new Set(leads.map((l) => l.campaignId).filter((c): c is number => c != null));
  for (const c of used) for (const d of defsByCampaign[c] ?? []) if (!labels.has(colId(d.label))) labels.set(colId(d.label), d.label.trim());
  const out: Column[] = [];
  for (const [id, label] of labels) {
    const vals = leads.map((l) => read(l, id)).filter(Boolean);
    if (!vals.length) continue;
    const nums = vals.map(num).filter((n): n is number => n !== null);
    if (nums.length >= Math.max(1, vals.length * 0.7)) {
      out.push({ id, label, kind: "number", filled: vals.length, min: Math.min(...nums), max: Math.max(...nums) });
      continue;
    }
    const counts = new Map<string, { value: string; count: number }>();
    for (const v of vals) { const k = v.toLowerCase(); const e = counts.get(k); if (e) e.count++; else counts.set(k, { value: v, count: 1 }); }
    const options = [...counts.values()].sort((a, b) => b.count - a.count);
    // a handful of repeated values reads as options to tick; anything else is searched as text
    if (options.length <= 15 && options.length < vals.length) out.push({ id, label, kind: "choice", filled: vals.length, options });
    else out.push({ id, label, kind: "text", filled: vals.length });
  }
  return out;
}

/** Does this business pass every condition? */
export function matches(l: TargetLead, rules: Rule[], read: (l: TargetLead, col: string) => string) {
  for (const r of rules) {
    const v = read(l, r.col);
    if (r.min != null || r.max != null) {
      const n = num(v);
      if (n === null) return false;
      if (r.min != null && n < r.min) return false;
      if (r.max != null && n > r.max) return false;
    }
    // ticked options and "contains" text: either one is enough
    const hasV = !!r.values?.length, hasT = !!r.text?.trim();
    if (hasV || hasT) {
      const okV = hasV && r.values!.some((x) => x.toLowerCase() === v.toLowerCase());
      const okT = hasT && v.toLowerCase().includes(r.text!.trim().toLowerCase());
      if (!okV && !okT) return false;
    }
  }
  return true;
}

/** A rule with nothing filled in yet doesn't narrow anything. */
export const ruleSet = (r: Rule) => r.min != null || r.max != null || !!r.values?.length || !!r.text?.trim();

/** Short text for a rule, e.g. "Est. IPs - Best ≥ 10", "Confidence: High, Medium". */
export function describe(r: Rule, cols: Column[]) {
  const label = cols.find((c) => c.id === r.col)?.label ?? r.col;
  if (r.min != null && r.max != null) return `${label} ${r.min}–${r.max}`;
  if (r.min != null) return `${label} ≥ ${r.min}`;
  if (r.max != null) return `${label} ≤ ${r.max}`;
  const parts = [r.values?.length ? r.values.join(", ") : "", r.text?.trim() ? `has “${r.text.trim()}”` : ""].filter(Boolean);
  if (parts.length) return `${label}: ${parts.join(" or ")}`;
  return label;
}

/**
 * A starting point from the columns this list has: rank by the best headcount estimate (or IPs), keep the
 * bigger ones, prefer confident estimates, businesses still operating, and ones not already on the CBA list.
 */
export function suggest(cols: Column[]): Targets {
  const numCols = cols.filter((c) => c.kind === "number");
  const pick = (res: RegExp[]) => { for (const re of res) { const c = numCols.find((x) => re.test(x.label)); if (c) return c; } return undefined; };
  const rank = pick([/ips?\b.*best|best.*ips?\b/i, /\bbest\b/i, /insured|\bips?\b/i, /employ|staff|worker|headcount/i]) ?? numCols[0];
  const rules: Rule[] = [];
  if (rank) rules.push({ col: rank.id, min: rank.max != null && rank.max >= 10 ? 10 : 5 });
  const choice = (re: RegExp) => cols.find((c) => c.kind === "choice" && re.test(c.label));
  const conf = choice(/confidence/i);
  if (conf) { const vals = conf.options!.map((o) => o.value).filter((v) => /high|medium|med\b/i.test(v)); if (vals.length) rules.push({ col: conf.id, values: vals }); }
  const op = cols.find((c) => /still operating|operating|open/i.test(c.label));
  if (op) {
    // a few clean options (Yes / No) are ticked; varied wording ("active - review 3 months ago") is matched on "active"
    const ok = op.kind === "choice" ? op.options!.map((o) => o.value).filter((v) => /^(active|open|yes|operating)\b/i.test(v.trim()) && !/closed|inactive/i.test(v)) : [];
    if (op.kind === "choice" && ok.length && ok.length <= 3) rules.push({ col: op.id, values: ok });
    else if (op.options?.some((o) => /active/i.test(o.value)) || op.kind !== "choice") rules.push({ col: op.id, text: "active" });
    else if (ok.length) rules.push({ col: op.id, values: ok });
  }
  const cba = choice(/\bcba\b/i);
  if (cba) { const vals = cba.options!.map((o) => o.value).filter((v) => /not on|not found|no match|not registered/i.test(v)); if (vals.length) rules.push({ col: cba.id, values: vals }); }
  return { on: true, rank: rank?.id ?? null, rules: rules.filter(ruleSet) };
}
