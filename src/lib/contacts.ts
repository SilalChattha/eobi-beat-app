/**
 * The people at a business: owner, manager, HR, accountant… each with a designation and a number.
 *
 * The first person is the main contact. The business's own "contact person" and "phone" fields are kept in step
 * with the list (main contact's name; every number, main contact's first), so calling, WhatsApp, letters,
 * exports and searches keep working as before. A business saved before this has no list: its contact person and
 * phone are read as one person until the list is first edited.
 */
export type Contact = { id: string; name: string; designation: string; phone: string };

export const DESIGNATIONS = ["Owner", "Partner", "CEO", "Director", "General Manager", "Manager", "HR", "Accountant", "Admin", "Receptionist", "Supervisor"];

const newId = () => Math.random().toString(36).slice(2, 10);

/** The people at a business, reading an older business's single contact as one person. */
export function contactsOf(l: { contacts?: Contact[] | null; contactPerson?: string | null; phones?: string | null }): Contact[] {
  if (l.contacts?.length) return l.contacts;
  const name = (l.contactPerson ?? "").trim(), phone = (l.phones ?? "").trim();
  return name || phone ? [{ id: "main", name, designation: "", phone }] : [];
}

/** Trimmed, empty people dropped, every one with an id; at most 30. */
export function cleanContacts(list: unknown): Contact[] {
  if (!Array.isArray(list)) return [];
  const out: Contact[] = [];
  for (const c of list as Partial<Contact>[]) {
    const x = { id: String(c?.id || newId()).slice(0, 20), name: String(c?.name ?? "").trim().slice(0, 120), designation: String(c?.designation ?? "").trim().slice(0, 60), phone: String(c?.phone ?? "").trim().slice(0, 80) };
    if (x.name || x.phone) out.push(x);
  }
  return out.slice(0, 30);
}

const digits = (p: string) => p.replace(/\D/g, "").slice(-10);
/** Numbers in a phone field ("0300-1234567, 042 3577 1234" → two). */
export const numbersIn = (s: string) => s.split(/[,;/\n]+|\s{2,}/).map((x) => x.trim()).filter((x) => digits(x).length >= 7);

/** The business's contact person and phone fields for a list of people. */
export function summaryOf(list: Contact[]) {
  const seen = new Set<string>();
  const phones: string[] = [];
  for (const c of list) for (const n of numbersIn(c.phone).length ? numbersIn(c.phone) : c.phone ? [c.phone] : []) {
    const k = digits(n) || n;
    if (!seen.has(k)) { seen.add(k); phones.push(n); }
  }
  return { contactPerson: list[0]?.name ?? "", phones: phones.join(", ") };
}

/** One line per list, for the history of changes ("Ali Raza (Owner) 0300…; Sana (HR)"). */
export function describeContacts(list: Contact[]) {
  return list.map((c) => [c.name || "(no name)", c.designation ? `(${c.designation})` : "", c.phone].filter(Boolean).join(" ")).join("; ");
}

/** Add someone met on a visit, or update them if already listed (matched by name). */
export function withPerson(list: Contact[], p: { name: string; designation?: string; phone?: string }): Contact[] {
  const name = p.name.trim();
  if (!name) return list;
  const i = list.findIndex((c) => c.name.trim().toLowerCase() === name.toLowerCase());
  if (i < 0) return [...list, { id: newId(), name, designation: (p.designation ?? "").trim(), phone: (p.phone ?? "").trim() }];
  const c = list[i];
  const next = { ...c, designation: p.designation?.trim() || c.designation, phone: p.phone?.trim() || c.phone };
  return list.map((x, j) => (j === i ? next : x));
}

/** "Ali Raza (Owner)" */
export const personLabel = (c: { name: string; designation?: string }) => (c.designation ? `${c.name} (${c.designation})` : c.name);
