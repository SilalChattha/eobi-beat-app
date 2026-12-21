import {
  pgTable, serial, text, integer, boolean, timestamp, date, jsonb, primaryKey, index, uniqueIndex, doublePrecision, bigint, real,
} from "drizzle-orm/pg-core";

/** A regional office: its letterhead, letter wording and the shared dispatch serial. */
export const offices = pgTable("offices", {
  id: serial("id").primaryKey(),
  code: text("code").notNull(), // e.g. LHRN
  name: text("name").notNull(), // e.g. Regional Office Lahore North
  addressLines: text("address_lines").notNull(), // newline separated, printed under "Regional Office:"
  phone: text("phone").notNull(),
  refPrefix: text("ref_prefix").notNull(), // e.g. EOBI/RO/LHRN/R&C/
  nextRef: integer("next_ref").notNull().default(1),
  templateSet: text("template_set").notNull().default("lahore"), // lahore | karimabad
  signatoryDefault: text("signatory_default").notNull().default("REGIONAL HEAD"),
  /** CBA region names that belong to this office (the EOBI directory keeps full details for these) */
  cbaRegions: jsonb("cba_regions").$type<string[]>().notNull().default([]),
});

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  phone: text("phone"),
  designation: text("designation").notNull().default("Beat Officer"),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("officer"), // admin | officer
  color: text("color").notNull().default("#6D28D9"),
  officeId: integer("office_id").references(() => offices.id),
  signatureDataUrl: text("signature_data_url"),
  signatureWidth: integer("signature_width").notNull().default(150),
  signatoryLine: text("signatory_line").notNull().default("REGIONAL HEAD"),
  showFooter: boolean("show_footer").notNull().default(true),
  /** Area officer printed at the foot of notices by default (may be a colleague). Empty = use own name/phone. */
  footerName: text("footer_name"),
  footerCell: text("footer_cell"),
  /** Their own WhatsApp message for sending notices, with {business}, {letter}, {ref}… Empty = the standard one. */
  waMessage: text("wa_message"),
  pinHash: text("pin_hash"),
  /** Ask for the PIN before notices are signed. Officers can turn this off in Settings. */
  pinRequired: boolean("pin_required").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("users_email_idx").on(t.email)]);

export const beats = pgTable("beats", {
  id: serial("id").primaryKey(),
  officeId: integer("office_id").notNull().references(() => offices.id),
  name: text("name").notNull(),
});

export const beatMembers = pgTable("beat_members", {
  beatId: integer("beat_id").notNull().references(() => beats.id),
  userId: integer("user_id").notNull().references(() => users.id),
}, (t) => [primaryKey({ columns: [t.beatId, t.userId] })]);

export const invites = pgTable("invites", {
  token: text("token").primaryKey(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  role: text("role").notNull().default("officer"),
  beatId: integer("beat_id").references(() => beats.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

export type FieldDef = { key: string; label: string; type: "text" | "number" | "date" };

/** One uploaded list, e.g. "Gulberg Businesses" or "Lahore Hospitals". */
export const campaigns = pgTable("campaigns", {
  id: serial("id").primaryKey(),
  beatId: integer("beat_id").notNull().references(() => beats.id),
  name: text("name").notNull(),
  sourceFile: text("source_file"),
  fieldDefs: jsonb("field_defs").$type<FieldDef[]>().notNull().default([]),
  /** Original columns, in order, with the lead field each maps to — used to export back in the same layout. */
  columns: jsonb("columns").$type<{ header: string; target: string }[]>().notNull().default([]),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const leads = pgTable("leads", {
  id: serial("id").primaryKey(),
  beatId: integer("beat_id").notNull().references(() => beats.id),
  campaignId: integer("campaign_id").references(() => campaigns.id),
  name: text("name").notNull(),
  address: text("address").notNull().default(""),
  location: text("location").notNull().default(""), // building / market — used for grouping
  area: text("area").notNull().default(""), // e.g. Gulberg III, Faisal Town
  category: text("category").notNull().default(""),
  contactPerson: text("contact_person").notNull().default(""),
  phones: text("phones").notNull().default(""),
  /** the people at the business (lib/contacts); contactPerson / phones above are kept in step with it */
  contacts: jsonb("contacts").$type<{ id: string; name: string; designation: string; phone: string }[]>().notNull().default([]),
  /** When the business started operating (as told by the owner); EOBI dues run from this date. */
  businessStarted: date("business_started"),
  insuredPersons: integer("insured_persons"),
  eobiNo: text("eobi_no").notNull().default(""),
  status: text("status").notNull().default("not_visited"),
  nextFollowUp: date("next_follow_up"),
  followUpNote: text("follow_up_note").notNull().default(""),
  extra: jsonb("extra").$type<Record<string, string>>().notNull().default({}),
  rowIndex: integer("row_index").notNull().default(0),
  /** Employer of interest: shown in the Starred filter and on Today. Shared with the team. */
  starred: boolean("starred").notNull().default(false),
  /** Resolved leads drop out of Today, counts, letters due and bulk notices until reopened. */
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedBy: integer("resolved_by"),
  /**
   * Where it is, for Near me. `geo` says how it was found, most exact first:
   * site (GPS while visiting), map (pin set by hand), finder (Lead Finder), building (shares its building's
   * position), lookup (building found by name on OpenStreetMap). '' = not on the map yet.
   */
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  geo: text("geo").notNull().default(""),
  geoAt: timestamp("geo_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: integer("updated_by").references(() => users.id),
}, (t) => [index("leads_beat_idx").on(t.beatId), index("leads_campaign_idx").on(t.campaignId)]);

/** Timeline entries: calls, visits, notes, notices, status changes. */
export const activities = pgTable("activities", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => users.id),
  kind: text("kind").notNull(), // call_out | call_in | visit (we went) | visit_in (they came) | whatsapp | info | note | notice | import
  outcome: text("outcome").notNull().default(""),
  note: text("note").notNull().default(""),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  clientId: text("client_id"), // idempotency key for offline-queued logs
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("activities_lead_idx").on(t.leadId), uniqueIndex("activities_client_idx").on(t.clientId)]);

/** Field-level audit trail: who changed what, from what, to what. Drives "Silal changed 4 things". */
export const changes = pgTable("changes", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => users.id),
  field: text("field").notNull(),
  oldValue: text("old_value"),
  newValue: text("new_value"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("changes_lead_idx").on(t.leadId)]);

/** When each user last looked at each lead. Anything newer by someone else is "unseen". */
export const leadViews = pgTable("lead_views", {
  userId: integer("user_id").notNull().references(() => users.id),
  leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.leadId] })]);

export const presence = pgTable("presence", {
  userId: integer("user_id").primaryKey().references(() => users.id),
  leadId: integer("lead_id"),
  at: timestamp("at", { withTimezone: true }).notNull(),
});

export const mentions = pgTable("mentions", {
  id: serial("id").primaryKey(),
  activityId: integer("activity_id").notNull().references(() => activities.id, { onDelete: "cascade" }),
  leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  userId: integer("user_id").notNull().references(() => users.id),
  byUserId: integer("by_user_id").references(() => users.id),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const noticeBatches = pgTable("notice_batches", {
  id: serial("id").primaryKey(),
  officeId: integer("office_id").notNull().references(() => offices.id),
  beatId: integer("beat_id").references(() => beats.id),
  createdBy: integer("created_by").notNull().references(() => users.id),
  issueDate: date("issue_date").notNull(),
  officerName: text("officer_name").notNull().default(""),
  officerCell: text("officer_cell").notNull().default(""),
  signedBy: integer("signed_by").references(() => users.id),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Every letter ever issued (or back-filled from paper records). */
export const notices = pgTable("notices", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  batchId: integer("batch_id").references(() => noticeBatches.id),
  type: text("type").notNull(), // letter1 | reminder1 | final | showcause
  refNo: text("ref_no").notNull(),
  issueDate: date("issue_date").notNull(),
  voided: boolean("voided").notNull().default(false),
  createdBy: integer("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Bumped on any change (void, edit), so phones can fetch only what changed. */
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("notices_lead_idx").on(t.leadId)]);

// ---------------------------------------------------------------- EOBI directory (registered employers, from CBA)

/**
 * Every employer registered with EOBI, kept in step with the CBA database by the office PC helper.
 * One row per main + sub code. `seq` goes up on every change, so phones fetch only what changed.
 * Address and other details are kept only for our regions (`ours`).
 */
export const eobiEmployers = pgTable("eobi_employers", {
  id: serial("id").primaryKey(),
  mainCode: text("main_code").notNull(),
  subCode: text("sub_code").notNull().default(""),
  name: text("name").notNull(),
  nameKey: text("name_key").notNull().default(""), // lower-case letters/digits only, for searching
  region: text("region").notNull().default(""),
  city: text("city").notNull().default(""),
  address: text("address").notNull().default(""),
  status: text("status").notNull().default(""),
  regDate: text("reg_date").notNull().default(""),
  ips: integer("ips"),
  extra: jsonb("extra").$type<Record<string, string>>().notNull().default({}),
  ours: boolean("ours").notNull().default(false),
  removed: boolean("removed").notNull().default(false),
  hash: text("hash").notNull().default(""),
  seq: bigint("seq", { mode: "number" }).notNull().default(0),
  seenSync: integer("seen_sync"),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("eobi_emp_code").on(t.mainCode, t.subCode),
  index("eobi_emp_seq").on(t.seq),
  index("eobi_emp_region").on(t.region),
]);

/** One pass of the helper over the CBA database: when, from which PC, and what changed. */
export const eobiSyncs = pgTable("eobi_syncs", {
  id: serial("id").primaryKey(),
  helperId: integer("helper_id").references(() => helpers.id),
  full: boolean("full").notNull().default(false),
  status: text("status").notNull().default("running"), // running | done | error
  total: integer("total").notNull().default(0),
  added: integer("added").notNull().default(0),
  changed: integer("changed").notNull().default(0),
  removed: integer("removed").notNull().default(0),
  message: text("message").notNull().default(""),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

/** A business on our lists that the helper found registered in CBA, waiting for the officer to confirm. */
export const leadCba = pgTable("lead_cba", {
  leadId: integer("lead_id").primaryKey().references(() => leads.id, { onDelete: "cascade" }),
  employerId: integer("employer_id").references(() => eobiEmployers.id, { onDelete: "set null" }),
  mainCode: text("main_code").notNull(),
  subCode: text("sub_code").notNull().default(""),
  name: text("name").notNull(),
  region: text("region").notNull().default(""),
  status: text("status").notNull().default(""),
  score: real("score").notNull().default(0),
  addr: real("addr").notNull().default(0),
  state: text("state").notNull().default("new"), // new | confirmed | dismissed
  foundAt: timestamp("found_at", { withTimezone: true }).notNull().defaultNow(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decidedBy: integer("decided_by").references(() => users.id),
}, (t) => [index("lead_cba_state").on(t.state)]);

// ---------------------------------------------------------------- office PC helper

/** A PC running the Beat App helper (Google Maps search + live CBA on the EOBI network). */
export const helpers = pgTable("helpers", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  cbaReachable: boolean("cba_reachable").notNull().default(false),
  busy: text("busy").notNull().default(""),
  version: text("version").notNull().default(""),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A Lead Finder search. The helper saves its place after every step in `checkpoint`, so it can pause and resume anywhere. */
export const finderJobs = pgTable("finder_jobs", {
  id: serial("id").primaryKey(),
  createdBy: integer("created_by").notNull().references(() => users.id),
  label: text("label").notNull(),
  params: jsonb("params").$type<{ center: [number, number]; radius: number; sectors: string[]; mode: string; cba: boolean; details: boolean;
    /** "locate": find buildings on Google Maps by name, for Near me (items = the buildings) */
    kind?: "locate"; items?: { key: string; name: string; vicinity: string; city: string; office: number }[] }>().notNull(),
  // queued -> running -> done; paused / stopped / error. `wanted` is what the officer asked for: run | pause | stop
  status: text("status").notNull().default("queued"),
  wanted: text("wanted").notNull().default("run"),
  message: text("message").notNull().default(""),
  progress: jsonb("progress").$type<{ step?: string; done?: number; total?: number; note?: string }>().notNull().default({}),
  checkpoint: jsonb("checkpoint").$type<Record<string, unknown>>().notNull().default({}),
  log: jsonb("log").$type<string[]>().notNull().default([]),
  cbaPending: boolean("cba_pending").notNull().default(false),
  helperId: integer("helper_id").references(() => helpers.id),
  heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Places a search found (kept even when rejected, with the reason, so the search can resume). */
export const finderResults = pgTable("finder_results", {
  id: serial("id").primaryKey(),
  jobId: integer("job_id").notNull().references(() => finderJobs.id, { onDelete: "cascade" }),
  placeId: text("place_id").notNull(),
  name: text("name").notNull(),
  sector: text("sector").notNull().default(""),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}), // everything the helper read
  rejected: text("rejected").notNull().default(""),
  cbaStatus: text("cba_status").notNull().default(""),
  priority: text("priority").notNull().default(""),
  leadId: integer("lead_id").references(() => leads.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("finder_results_job_place").on(t.jobId, t.placeId)]);

/** A live CBA lookup asked for in the app, done by a helper on the EOBI network. */
export const cbaChecks = pgTable("cba_checks", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id").references(() => leads.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  address: text("address").notNull().default(""),
  requestedBy: integer("requested_by").notNull().references(() => users.id),
  status: text("status").notNull().default("queued"), // queued | running | done | error
  result: jsonb("result").$type<Record<string, unknown>>(),
  helperId: integer("helper_id").references(() => helpers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  doneAt: timestamp("done_at", { withTimezone: true }),
}, (t) => [index("cba_checks_lead_idx").on(t.leadId)]);

export type Lead = typeof leads.$inferSelect;
export type User = typeof users.$inferSelect;
export type Office = typeof offices.$inferSelect;
export type Notice = typeof notices.$inferSelect;
export type Activity = typeof activities.$inferSelect;

// ---------------------------------------------------------------- offline sync

/**
 * Changes made on a phone (possibly offline) and replayed here. The id is made on the phone, so a change
 * sent twice (flaky signal, retry) is applied once; the stored result is returned again.
 */
export const clientOps = pgTable("client_ops", {
  id: text("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id),
  kind: text("kind").notNull(),
  result: jsonb("result").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("client_ops_user_idx").on(t.userId)]);

/**
 * Ref numbers held by an officer's phone for issuing notices offline. Taken from the office serial while
 * online; letters issued offline use them, unused ones can be given back.
 */
export const refReservations = pgTable("ref_reservations", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id),
  officeId: integer("office_id").notNull().references(() => offices.id),
  firstRef: integer("first_ref").notNull(),
  lastRef: integer("last_ref").notNull(),
  returnedAt: timestamp("returned_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("ref_res_user_idx").on(t.userId)]);

/** A building's position (keyed by its normalised name per office): looked up once by name, or pinned on site. */
export const places = pgTable("places", {
  id: serial("id").primaryKey(),
  officeId: integer("office_id").notNull().references(() => offices.id),
  key: text("key").notNull(),
  name: text("name").notNull().default(""),
  query: text("query").notNull().default(""),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  /** lookup | site | map | finder; "none" = looked up and not found */
  source: text("source").notNull().default(""),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("places_office_key").on(t.officeId, t.key)]);
