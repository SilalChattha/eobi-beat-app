import { CLOSED_STATUSES, LETTER_ORDER, type LetterKey, letterOf, statusOf } from "./constants";

export type NoticeLite = { type: string; refNo: string; issueDate: string; voided?: boolean };

/** Latest non-voided notice of each type for a lead. */
export function chain(notices: NoticeLite[]): Partial<Record<LetterKey, NoticeLite>> {
  const out: Partial<Record<LetterKey, NoticeLite>> = {};
  for (const n of notices) {
    if (n.voided) continue;
    const k = n.type as LetterKey;
    if (!LETTER_ORDER.includes(k)) continue;
    const cur = out[k];
    if (!cur || n.issueDate >= cur.issueDate) out[k] = n;
  }
  return out;
}

/**
 * Which letter is due next. No gaps are enforced between letters — people forget,
 * and this app is the reminder — but closed cases and already-issued show causes are skipped.
 */
export function nextLetter(notices: NoticeLite[], status: string): { type: LetterKey | null; reason?: string } {
  if (CLOSED_STATUSES.includes(status)) return { type: null, reason: statusOf(status).label };
  const c = chain(notices);
  if (c.showcause) return { type: null, reason: `Show cause issued ${c.showcause.issueDate.split("-").reverse().join("/")}, reply awaited` };
  let highest = -1;
  LETTER_ORDER.forEach((k, i) => { if (c[k]) highest = i; });
  return { type: LETTER_ORDER[highest + 1] };
}

/** The earlier letters a given letter should cite (only those actually sent, in order). */
export function citations(notices: NoticeLite[], forType: LetterKey): { type: LetterKey; refNo: string; issueDate: string }[] {
  const c = chain(notices);
  const idx = LETTER_ORDER.indexOf(forType);
  return LETTER_ORDER.slice(0, idx).filter((k) => c[k]).map((k) => ({ type: k, refNo: c[k]!.refNo, issueDate: c[k]!.issueDate }));
}

/** Status a lead moves to after a letter, unless it is already further along. */
export function statusAfterLetter(current: string, letter: LetterKey): string {
  if (CLOSED_STATUSES.includes(current) || current === "escalate") return current;
  const order = ["letter1", "reminder1", "final", "showcause"];
  const curIdx = order.indexOf(current);
  return curIdx > order.indexOf(letter) ? current : letter;
}

export const letterLabel = (k: string) => letterOf(k)?.label ?? k;
