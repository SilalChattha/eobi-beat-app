/** The message sent with a notice on WhatsApp: each officer can keep their own wording, with fill-ins. */

export const WA_FIELDS = [
  { key: "business", label: "Business name", sample: "360 DYNAMIC MEDIA (PVT) LTD" },
  { key: "letter", label: "Letter", sample: "First Reminder" },
  { key: "ref", label: "Ref. no.", sample: "EOBI/RO/LHRN/R&C/6990" },
  { key: "date", label: "Letter date", sample: "20/11/2026" },
  { key: "officer", label: "Contact officer", sample: "Waqas Muzaffar" },
  { key: "officer cell", label: "Officer's cell", sample: "0300-1234567" },
  { key: "office", label: "Office", sample: "Regional Office Lahore North" },
] as const;
export type WaValues = Record<(typeof WA_FIELDS)[number]["key"], string>;

export const DEFAULT_WA = `Assalam-o-Alaikum,

Please find attached the {letter} (Ref. {ref}, dated {date}) issued by the Employees' Old-Age Benefits Institution to M/S {business}.

For registration or any query, please contact {officer} ({officer cell}).

EOBI, {office}`;

export const sampleValues = Object.fromEntries(WA_FIELDS.map((f) => [f.key, f.sample])) as WaValues;

/** Put the letter's details into the template. "({officer cell})" disappears when there's no cell number. */
export function fillWa(template: string | null | undefined, v: WaValues) {
  let t = (template?.trim() ? template : DEFAULT_WA).replace(/\r/g, "");
  if (!v["officer cell"]) t = t.replace(/\s*\(\{officer cell\}\)/gi, "");
  return t.replace(/\{([a-z ]+)\}/gi, (m, k: string) => (k.toLowerCase() in v ? v[k.toLowerCase() as keyof WaValues] : m));
}

/** Turn a filled-in message back into a template, so a message edited while sending can be kept for next time. */
export function toTemplate(text: string, v: WaValues) {
  let t = text.replace(/\r/g, "");
  const entries = (Object.entries(v) as [keyof WaValues, string][]).filter(([, x]) => x && x.trim().length >= 2).sort((a, b) => b[1].length - a[1].length);
  // a bare ref number ("6990") counts too, but only as a whole number
  for (const [k, x] of entries) t = t.split(x).join(`\u0000${k}\u0001`);
  const bare = v.ref.match(/(\d+)$/)?.[1];
  if (bare) t = t.replace(new RegExp(`(?<![\\d\\u0000-\\u0001a-z/])${bare}(?!\\d)`, "g"), "\u0000ref\u0001");
  return t.replace(/\u0000([a-z ]+)\u0001/g, "{$1}");
}
