export const STATUSES = [
  { key: "not_visited", label: "Not visited", bg: "#ECEFEB", fg: "#3F4943" },
  { key: "contacted", label: "Contacted", bg: "#E3ECFA", fg: "#1D4ED8" },
  { key: "info_collected", label: "Info collected", bg: "#E0F2FE", fg: "#075985" },
  { key: "needs_verification", label: "Needs verification", bg: "#EDE7FA", fg: "#5B3BB5" },
  { key: "letter1", label: "1st letter", bg: "#FFF1D6", fg: "#7A4300" },
  { key: "reminder1", label: "1st reminder", bg: "#FDE6CC", fg: "#8F3A00" },
  { key: "final", label: "Final reminder", bg: "#FCDCCB", fg: "#9A300D" },
  { key: "showcause", label: "Show cause", bg: "#F9D6D3", fg: "#A01C1C" },
  { key: "reg_in_progress", label: "Registration in progress", bg: "#DCF3E6", fg: "#0E5A3C" },
  { key: "registered", label: "Registered", bg: "#C9EBD7", fg: "#08402A" },
  { key: "defaulter", label: "Defaulter", bg: "#FDE2E2", fg: "#991B1B" },
  { key: "not_applicable", label: "Not applicable", bg: "#F1F3F0", fg: "#5B675F" },
  { key: "escalate", label: "Escalate", bg: "#FEE2E2", fg: "#7F1D1D" },
] as const;

export type StatusKey = (typeof STATUSES)[number]["key"];
export const statusOf = (k: string) => STATUSES.find((s) => s.key === k) ?? STATUSES[0];

export const LETTERS = [
  { key: "letter1", label: "1st Letter for Registration", short: "Letter", color: "#E0A33A", replyDays: 7 },
  { key: "reminder1", label: "First Reminder", short: "1st rem.", color: "#E07B2E", replyDays: 7 },
  { key: "final", label: "Final Reminder", short: "Final", color: "#D65A2A", replyDays: 14 },
  { key: "showcause", label: "Show Cause Notice", short: "Show cause", color: "#B42323", replyDays: 7 },
] as const;
export type LetterKey = (typeof LETTERS)[number]["key"];
export const letterOf = (k: string) => LETTERS.find((l) => l.key === k)!;
export const LETTER_ORDER: LetterKey[] = ["letter1", "reminder1", "final", "showcause"];

/** Statuses for which no more registration letters should be sent. */
export const CLOSED_STATUSES = ["reg_in_progress", "registered", "not_applicable", "defaulter"];

export const ACTIVITY_KINDS = [
  { key: "call_out", label: "Call out" },
  { key: "call_in", label: "Call in" },
  { key: "visit", label: "Visit" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "info", label: "Info" },
] as const;

export const OUTCOMES = ["Spoke to owner", "Spoke to manager", "Not available", "Will register", "Asked for time", "Refused", "Closed / not found", "Wrong number"];

/** Outcome → suggested status. */
export const OUTCOME_STATUS: Record<string, StatusKey> = {
  "Spoke to owner": "contacted",
  "Spoke to manager": "contacted",
  "Will register": "reg_in_progress",
  Refused: "escalate",
  "Closed / not found": "not_applicable",
};

export const LEAD_FIELDS = [
  { key: "name", label: "Name" },
  { key: "address", label: "Address" },
  { key: "location", label: "Building / market" },
  { key: "area", label: "Area" },
  { key: "category", label: "Category" },
  { key: "contactPerson", label: "Contact person" },
  { key: "phones", label: "Phone" },
  { key: "insuredPersons", label: "Insured persons" },
  { key: "eobiNo", label: "EOBI reg. no." },
  { key: "status", label: "Status" },
  { key: "nextFollowUp", label: "Next follow-up" },
  { key: "starred", label: "Starred" },
  { key: "resolved", label: "Resolved" },
] as const;
export const fieldLabel = (k: string) => LEAD_FIELDS.find((f) => f.key === k)?.label ?? k;

export const USER_COLORS = ["#0F766E", "#6D28D9", "#B45309", "#1D4ED8", "#BE185D", "#4D7C0F"];
