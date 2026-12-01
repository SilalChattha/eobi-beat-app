import {
  pgTable, serial, text, integer, boolean, timestamp, date, jsonb, primaryKey, index, uniqueIndex,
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
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: integer("updated_by").references(() => users.id),
}, (t) => [index("leads_beat_idx").on(t.beatId), index("leads_campaign_idx").on(t.campaignId)]);

/** Timeline entries: calls, visits, notes, notices, status changes. */
export const activities = pgTable("activities", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => users.id),
  kind: text("kind").notNull(), // call_out | call_in | visit | whatsapp | info | note | notice | import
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
}, (t) => [index("notices_lead_idx").on(t.leadId)]);

export type Lead = typeof leads.$inferSelect;
export type User = typeof users.$inferSelect;
export type Office = typeof offices.$inferSelect;
export type Notice = typeof notices.$inferSelect;
export type Activity = typeof activities.$inferSelect;
