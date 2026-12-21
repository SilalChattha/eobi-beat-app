"use client";
/**
 * The phone's copy of the officer's beats (IndexedDB). Filled and kept fresh by ./sync; read by the screens
 * that open from the saved copy; changed straight away by ./actions when the officer saves something.
 *
 * Records made on the phone before the server has them (a business added offline, a visit logged offline)
 * have negative ids and carry the id of the queued change that made them (`op`).
 */
import { openDB, type DBSchema, type IDBPDatabase } from "idb";

export type LLead = {
  id: number; beatId: number; campaignId: number | null; name: string; address: string; location: string; area: string;
  category: string; contactPerson: string; phones: string; businessStarted: string | null; insuredPersons: number | null;
  eobiNo: string; status: string; nextFollowUp: string | null; followUpNote: string; extra: Record<string, string>;
  starred: boolean; resolved: boolean; rowIndex: number; updatedAt: string; op?: string;
  /** map position for Near me (missing on copies saved before it existed) */
  lat?: number | null; lng?: number | null; geo?: string;
  /** the people at the business (missing on copies saved before it existed) */
  contacts?: { id: string; name: string; designation: string; phone: string }[];
};
export type LNotice = {
  id: number; leadId: number; batchId: number | null; type: string; refNo: string; issueDate: string; voided: boolean;
  signed: boolean; footer: boolean; updatedAt: string; op?: string;
  /** as issued: who signed, and the area officer at the foot (to re-draw the letter offline) */
  signedBy?: number | null; officerName?: string; officerCell?: string;
};
export type LActivity = {
  id: number; leadId: number; userId: number | null; kind: string; outcome: string; note: string;
  meta: { categories?: string[]; noticeId?: number; recorded?: boolean }; at: string; op?: string;
};
export type LCampaign = { id: number; beatId: number; name: string; fieldDefs: { key: string; label: string; type?: string }[]; createdAt: string };
export type LOffice = { id: number; code: string; name: string; addressLines: string; phone: string; refPrefix: string; templateSet: string; signatoryDefault: string; nextRef: number };
export type LMe = {
  id: number; name: string; role: string; phone: string; color: string; signatureDataUrl: string | null; signatureWidth: number;
  signatoryLine: string; showFooter: boolean; footerName: string; footerCell: string; waMessage: string | null; pinHash: string | null;
};
export type LHeld = { id: number; officeId: number; first: number; last: number; used: number[]; at: string };
/** The EOBI directory on the phone (our regions): id 1, its latest change (seq) and when CBA was last read */
export type LDirectory = { id: number; officeId: number; total: number; seq: number; createdAt: string };
/** [id, name, mainCode, subCode, address, city, ips, seq, region, status] */
export type LDirRow = [number, string, string, string, string, string, number | null, number, string, string];

export type OpStatus = "waiting" | "failed";
export type LOp = { id: string; seq: number; kind: string; at: string; data: Record<string, unknown>; status: OpStatus; error?: string; tries: number; label: string; leadId?: number };

export type Meta = {
  cursor: { t: string; a: number } | null;
  me: LMe | null;
  userId: number | null;
  held: LHeld[];
  directories: LDirectory[];
  /** the directory on the phone: rows held (dirDone) and the last change downloaded (dirAfter), by directory id */
  dirDone: Record<number, number>;
  dirAfter: Record<number, number>;
  lastSync: string | null;
  /** temp id (negative) → real id, for businesses created offline */
  temp: Record<string, number>;
  seq: number;
};

interface Schema extends DBSchema {
  leads: { key: number; value: LLead; indexes: { campaignId: number } };
  notices: { key: number; value: LNotice; indexes: { leadId: number } };
  activities: { key: number; value: LActivity; indexes: { leadId: number } };
  campaigns: { key: number; value: LCampaign };
  beats: { key: number; value: { id: number; name: string; officeId: number } };
  offices: { key: number; value: LOffice };
  team: { key: number; value: { id: number; name: string; color: string; phone: string | null } };
  dir: { key: number; value: { id: number; imp: number; r: LDirRow }; indexes: { imp: number } };
  ops: { key: string; value: LOp; indexes: { seq: number } };
  meta: { key: string; value: unknown };
}

let dbp: Promise<IDBPDatabase<Schema>> | null = null;
export function localDb() {
  if (!dbp) {
    dbp = openDB<Schema>("beat-local", 3, {
      // creates whatever is missing, so an empty or older copy is repaired rather than breaking the app
      upgrade(db, _old, _new, tx) {
        const has = (n: string) => db.objectStoreNames.contains(n as never);
        if (has("dir") && tx.objectStore("dir").keyPath !== "id") db.deleteObjectStore("dir");
        if (!has("leads")) db.createObjectStore("leads", { keyPath: "id" }).createIndex("campaignId", "campaignId");
        if (!has("notices")) db.createObjectStore("notices", { keyPath: "id" }).createIndex("leadId", "leadId");
        if (!has("activities")) db.createObjectStore("activities", { keyPath: "id" }).createIndex("leadId", "leadId");
        if (!has("campaigns")) db.createObjectStore("campaigns", { keyPath: "id" });
        if (!has("beats")) db.createObjectStore("beats", { keyPath: "id" });
        if (!has("offices")) db.createObjectStore("offices", { keyPath: "id" });
        if (!has("team")) db.createObjectStore("team", { keyPath: "id" });
        if (!has("dir")) db.createObjectStore("dir", { keyPath: "id" }).createIndex("imp", "imp");
        if (!has("ops")) db.createObjectStore("ops", { keyPath: "id" }).createIndex("seq", "seq");
        if (!has("meta")) db.createObjectStore("meta");
      },
      blocking() { void dbp?.then((d) => d.close()); dbp = null; },
    });
  }
  return dbp;
}

const DEFAULT_META: Meta = { cursor: null, me: null, userId: null, held: [], directories: [], dirDone: {}, dirAfter: {}, lastSync: null, temp: {}, seq: 0 };

export async function getMeta(): Promise<Meta> {
  const db = await localDb();
  const keys = Object.keys(DEFAULT_META) as (keyof Meta)[];
  const vals = await Promise.all(keys.map((k) => db.get("meta", k)));
  const m = { ...DEFAULT_META } as Record<string, unknown>;
  keys.forEach((k, i) => { if (vals[i] !== undefined) m[k] = vals[i]; });
  return m as Meta;
}
export async function setMeta(patch: Partial<Meta>) {
  const db = await localDb();
  const tx = db.transaction("meta", "readwrite");
  for (const [k, v] of Object.entries(patch)) await tx.store.put(v, k);
  await tx.done;
}

/** Is there a copy on this phone at all (for this user)? */
export async function hasLocalCopy() {
  try { const m = await getMeta(); return !!(m.cursor && m.me); } catch { return false; }
}

/** Wipe everything (sign-out, or a different officer on this phone). */
export async function clearLocal() {
  const db = await localDb();
  const stores = ["leads", "notices", "activities", "campaigns", "beats", "offices", "team", "dir", "ops", "meta"] as const;
  const tx = db.transaction(stores as unknown as (typeof stores)[number][], "readwrite");
  await Promise.all(stores.map((s) => tx.objectStore(s).clear()));
  await tx.done;
}
