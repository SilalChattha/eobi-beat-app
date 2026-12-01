"use server";

import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import { and, eq, sql, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, schema } from "@/db";
import { createSession, destroySession, requireAdmin, requireMe, canSeeBeat } from "@/lib/session";
import { applyPatch, logActivity, markSeen, heartbeat, type LeadPatch, type LogInput } from "@/lib/server";
import { USER_COLORS } from "@/lib/constants";

const { users, invites, beats, beatMembers, offices, leads, campaigns, activities, noticeBatches, notices } = schema;

export type FormState = { error?: string; ok?: string } | undefined;

/* ---------------- auth ---------------- */

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") || "").trim().toLowerCase();
  const password = String(form.get("password") || "");
  const [u] = await db.select().from(users).where(eq(users.email, email));
  if (!u || !(await bcrypt.compare(password, u.passwordHash))) {
    await new Promise((r) => setTimeout(r, 700)); // slows down guessing
    return { error: "That email and password don't match. Check them and try again." };
  }
  await createSession(u.id);
  redirect("/");
}

export async function logout() {
  await destroySession();
  redirect("/login");
}

/** First run only: creates the office, the first beat and the admin account. */
export async function setupFirstAdmin(_: FormState, form: FormData): Promise<FormState> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  if (n > 0) return { error: "Setup is already done. Sign in instead." };
  const parsed = z.object({
    name: z.string().min(2), email: z.string().email(), password: z.string().min(8),
    officeName: z.string().min(2), officeCode: z.string().min(2), address: z.string().min(2), phone: z.string().min(3),
    refPrefix: z.string().min(2), nextRef: z.coerce.number().int().min(1), beatName: z.string().min(1),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Please fill every field (password at least 8 characters)." };
  const d = parsed.data;
  const [office] = await db.insert(offices).values({
    name: d.officeName, code: d.officeCode.toUpperCase(), addressLines: d.address, phone: d.phone, refPrefix: d.refPrefix, nextRef: d.nextRef,
  }).returning();
  const [beat] = await db.insert(beats).values({ officeId: office.id, name: d.beatName }).returning();
  const [u] = await db.insert(users).values({
    name: d.name, email: d.email.toLowerCase(), passwordHash: await bcrypt.hash(d.password, 10), role: "admin",
    color: USER_COLORS[0], officeId: office.id, designation: "Assistant Director",
  }).returning();
  await db.insert(beatMembers).values({ beatId: beat.id, userId: u.id });
  await createSession(u.id);
  redirect("/");
}

export async function acceptInvite(_: FormState, form: FormData): Promise<FormState> {
  const token = String(form.get("token") || "");
  const password = String(form.get("password") || "");
  const phone = String(form.get("phone") || "").trim();
  if (password.length < 8) return { error: "Password must be at least 8 characters." };
  const [inv] = await db.select().from(invites).where(eq(invites.token, token));
  if (!inv || inv.usedAt || inv.expiresAt < new Date()) return { error: "This link has expired or was already used. Ask your admin for a new one." };
  const [existing] = await db.select().from(users).where(eq(users.email, inv.email));
  // a password-reset link (made by an admin for an existing officer)
  if (inv.role === "reset") {
    if (!existing) return { error: "This account no longer exists." };
    await db.update(users).set({ passwordHash: await bcrypt.hash(password, 10) }).where(eq(users.id, existing.id));
    await db.update(invites).set({ usedAt: new Date() }).where(eq(invites.token, token));
    await createSession(existing.id);
    redirect("/");
  }
  if (existing) return { error: "An account with this email already exists. Sign in instead." };
  const [inviter] = await db.select().from(users).where(eq(users.id, inv.createdBy));
  const [beat] = inv.beatId ? await db.select().from(beats).where(eq(beats.id, inv.beatId)) : [];
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  const [u] = await db.insert(users).values({
    name: inv.name, email: inv.email, phone: phone || null, passwordHash: await bcrypt.hash(password, 10), role: inv.role,
    color: USER_COLORS[n % USER_COLORS.length], officeId: beat?.officeId ?? inviter?.officeId ?? null,
  }).returning();
  if (inv.beatId) await db.insert(beatMembers).values({ beatId: inv.beatId, userId: u.id }).onConflictDoNothing();
  await db.update(invites).set({ usedAt: new Date() }).where(eq(invites.token, token));
  await createSession(u.id);
  redirect("/");
}

/* ---------------- admin ---------------- */

/** A one-time link (2 days) an officer uses to choose a new password. Any earlier unused reset link stops working. */
export async function createResetLink(userId: number) {
  const me = await requireAdmin();
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) return { error: "Officer not found." };
  await db.delete(invites).where(and(eq(invites.email, u.email), eq(invites.role, "reset"), isNull(invites.usedAt)));
  const token = randomBytes(18).toString("base64url");
  await db.insert(invites).values({ token, email: u.email, name: u.name, role: "reset", createdBy: me.id, expiresAt: new Date(Date.now() + 2 * 86400000) });
  return { token, phone: u.phone ?? "" };
}

export async function createInvite(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireAdmin();
  const email = String(form.get("email") || "").trim().toLowerCase();
  const name = String(form.get("name") || "").trim();
  const beatId = Number(form.get("beatId")) || null;
  const role = form.get("role") === "admin" ? "admin" : "officer";
  if (!email.includes("@") || name.length < 2) return { error: "Enter a name and a valid email." };
  const token = randomBytes(18).toString("base64url");
  await db.insert(invites).values({ token, email, name, role, beatId, createdBy: me.id, expiresAt: new Date(Date.now() + 7 * 86400000) });
  revalidatePath("/admin");
  return { ok: token };
}

const officeSchema = z.object({
  name: z.string().trim().min(2), code: z.string().trim().min(2).max(12), addressLines: z.string().trim().min(2), phone: z.string().trim().min(3),
  refPrefix: z.string().trim().min(2), nextRef: z.coerce.number().int().min(1), templateSet: z.enum(["lahore", "karimabad"]),
  signatoryDefault: z.string().trim().min(2),
});

/** Add a regional office (its own letterhead, letter wording and dispatch serial). */
export async function createRegion(_: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = officeSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Fill in every field of the new region." };
  await db.insert(offices).values({ ...parsed.data, code: parsed.data.code.toUpperCase() });
  revalidatePath("/admin");
  return { ok: "Region added." };
}

export async function updateOffice(_: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const id = Number(form.get("officeId"));
  const parsed = officeSchema.safeParse(Object.fromEntries(form));
  if (!id || !parsed.success) return { error: "Check the region's fields." };
  await db.update(offices).set({ ...parsed.data, code: parsed.data.code.toUpperCase() }).where(eq(offices.id, id));
  revalidatePath("/admin");
  return { ok: "Saved." };
}

export async function createBeat(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireAdmin();
  const name = String(form.get("name") || "").trim();
  const officeId = Number(form.get("officeId"));
  if (!name || !officeId) return { error: "Name the beat." };
  const dupe = await db.select().from(beats).where(and(eq(beats.officeId, officeId), sql`lower(${beats.name}) = lower(${name})`));
  if (dupe.length) return { error: "This region already has a beat with that name." };
  const [b] = await db.insert(beats).values({ officeId, name }).returning();
  await db.insert(beatMembers).values({ beatId: b.id, userId: me.id }).onConflictDoNothing();
  revalidatePath("/admin");
  return { ok: "Beat added." };
}

export async function renameBeat(beatId: number, name: string): Promise<FormState> {
  await requireAdmin();
  if (!name.trim()) return { error: "Name can't be empty." };
  await db.update(beats).set({ name: name.trim() }).where(eq(beats.id, beatId));
  revalidatePath("/admin");
  return { ok: "Renamed." };
}

export async function setMembership(beatId: number, userId: number, member: boolean) {
  await requireAdmin();
  if (member) await db.insert(beatMembers).values({ beatId, userId }).onConflictDoNothing();
  else await db.delete(beatMembers).where(and(eq(beatMembers.beatId, beatId), eq(beatMembers.userId, userId)));
  revalidatePath("/admin");
}

/** Edit an officer: name, designation, phone, home region, role and the beats they work. */
export async function updateOfficer(input: {
  userId: number; name: string; designation: string; phone: string; officeId: number | null; role: "admin" | "officer"; beatIds: number[];
}): Promise<FormState> {
  const me = await requireAdmin();
  if (input.name.trim().length < 2) return { error: "Enter the officer's name." };
  if (input.userId === me.id && input.role !== "admin") return { error: "You can't remove your own admin access." };
  await db.update(users).set({
    name: input.name.trim(), designation: input.designation.trim() || "Beat Officer", phone: input.phone.trim() || null,
    officeId: input.officeId, role: input.role,
  }).where(eq(users.id, input.userId));
  await db.delete(beatMembers).where(eq(beatMembers.userId, input.userId));
  if (input.beatIds.length) await db.insert(beatMembers).values(input.beatIds.map((beatId) => ({ beatId, userId: input.userId }))).onConflictDoNothing();
  revalidatePath("/admin");
  return { ok: "Saved." };
}

/* ---------------- profile & signature ---------------- */

export async function saveSignature(input: {
  dataUrl: string | null; width: number; signatoryLine: string; showFooter: boolean; phone: string; pin?: string;
  footerName: string; footerCell: string;
}): Promise<{ ok?: true; error?: string }> {
  const me = await requireMe();
  if (input.dataUrl && !input.dataUrl.startsWith("data:image/png;base64,")) return { error: "The signature image wasn't readable. Try another photo." };
  if (input.dataUrl && input.dataUrl.length > 1_500_000) return { error: "The signature image is too large. Crop the photo closer to the signature and try again." };
  const set: Partial<typeof users.$inferInsert> = {
    signatureDataUrl: input.dataUrl, signatureWidth: Math.max(80, Math.min(240, Math.round(input.width))),
    signatoryLine: input.signatoryLine.trim() || "REGIONAL HEAD", showFooter: input.showFooter, phone: input.phone.trim() || null,
    footerName: input.footerName.trim() || null, footerCell: input.footerCell.trim() || null,
  };
  if (input.pin) {
    if (!/^\d{4,6}$/.test(input.pin)) return { error: "PIN must be 4–6 digits." };
    set.pinHash = await bcrypt.hash(input.pin, 10);
  }
  try {
    await db.update(users).set(set).where(eq(users.id, me.id));
  } catch (e) {
    console.error("saveSignature failed", e);
    return { error: "Couldn't save. If you just updated the app, run the latest database update (see README)." };
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function changePassword(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireMe();
  const cur = String(form.get("current") || "");
  const next = String(form.get("next") || "");
  if (!(await bcrypt.compare(cur, me.passwordHash))) return { error: "Current password is wrong." };
  if (next.length < 8) return { error: "New password must be at least 8 characters." };
  await db.update(users).set({ passwordHash: await bcrypt.hash(next, 10) }).where(eq(users.id, me.id));
  return { ok: "Password changed." };
}

/* ---------------- leads ---------------- */

export async function updateLeadAction(leadId: number, patch: LeadPatch) {
  const me = await requireMe();
  const n = await applyPatch(me, leadId, patch);
  revalidatePath(`/leads/${leadId}`);
  return { changed: n };
}

export async function logActivityAction(input: LogInput) {
  const me = await requireMe();
  const r = await logActivity(me, input);
  revalidatePath(`/leads/${input.leadId}`);
  revalidatePath("/");
  return r;
}

/** Used by the offline outbox: replays queued logs, skipping ones already saved. */
export async function syncOutbox(items: LogInput[]) {
  const me = await requireMe();
  const done: string[] = [];
  for (const it of items) {
    try { await logActivity(me, it); if (it.clientId) done.push(it.clientId); } catch { /* keep for next try */ }
  }
  revalidatePath("/");
  return done;
}

export async function markSeenAction(leadId: number) {
  const me = await requireMe();
  await markSeen(me, leadId);
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/leads");
}

export async function heartbeatAction(leadId: number | null) {
  const me = await requireMe();
  await heartbeat(me, leadId);
}

export async function createLeadAction(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireMe();
  const campaignId = Number(form.get("campaignId"));
  const [camp] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
  if (!camp || !canSeeBeat(me, camp.beatId)) return { error: "Pick a list for this business." };
  const name = String(form.get("name") || "").trim();
  if (name.length < 2) return { error: "Enter the business name." };
  const phones = String(form.get("phones") || "").trim();
  // duplicate check by name (case-insensitive) or phone in the same beat
  const dupes = await db.select({ id: leads.id, name: leads.name }).from(leads).where(and(eq(leads.beatId, camp.beatId),
    sql`(lower(${leads.name}) = lower(${name}) ${phones ? sql`or ${leads.phones} ilike ${"%" + phones.replace(/\D/g, "").slice(-7) + "%"}` : sql``})`));
  if (dupes.length && form.get("force") !== "1") return { error: `Possible duplicate: ${dupes.map((d) => d.name).join(", ")}. Submit again to add anyway.` };
  const [l] = await db.insert(leads).values({
    beatId: camp.beatId, campaignId, name, phones,
    address: String(form.get("address") || "").trim(), location: String(form.get("location") || "").trim(),
    area: String(form.get("area") || "").trim(), contactPerson: String(form.get("contactPerson") || "").trim(),
    insuredPersons: String(form.get("insuredPersons") || "").trim() ? Math.max(0, Math.round(Number(form.get("insuredPersons")))) || 0 : null,
    updatedBy: me.id,
  }).returning();
  await db.insert(activities).values({ leadId: l.id, userId: me.id, kind: "note", note: "Added this business" });
  redirect(`/leads/${l.id}`);
}

/* ---------------- notices ---------------- */

export async function voidBatch(batchId: number) {
  const me = await requireMe();
  const [b] = await db.select().from(noticeBatches).where(eq(noticeBatches.id, batchId));
  if (!b || (b.createdBy !== me.id && me.role !== "admin")) throw new Error("Not allowed");
  if (b.voidedAt) return;
  const ns = await db.select().from(notices).where(eq(notices.batchId, batchId));
  await db.update(noticeBatches).set({ voidedAt: new Date() }).where(eq(noticeBatches.id, batchId));
  await db.update(notices).set({ voided: true }).where(eq(notices.batchId, batchId));
  for (const n of ns) {
    // restore the status from before this batch (recorded in the change log)
    const [ch] = await db.select().from(schema.changes)
      .where(and(eq(schema.changes.leadId, n.leadId), eq(schema.changes.field, "status"), eq(schema.changes.newValue, n.type)))
      .orderBy(sql`${schema.changes.createdAt} desc`).limit(1);
    if (ch?.oldValue) await applyPatch(me, n.leadId, { status: ch.oldValue });
    await db.insert(activities).values({ leadId: n.leadId, userId: me.id, kind: "notice", outcome: "Voided", note: `Letter ref ${n.refNo} cancelled (batch #${batchId})` });
  }
  revalidatePath("/notices");
}

/* ---------------- lists (campaigns) ---------------- */

export async function renameCampaign(campaignId: number, name: string): Promise<FormState> {
  const me = await requireMe();
  const clean = name.trim();
  if (clean.length < 2) return { error: "Name must be at least 2 characters." };
  if (clean.length > 80) return { error: "Keep the name under 80 characters." };
  const [camp] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
  if (!camp || !canSeeBeat(me, camp.beatId)) return { error: "List not found." };
  await db.update(campaigns).set({ name: clean }).where(eq(campaigns.id, campaignId));
  revalidatePath("/leads");
  revalidatePath("/");
  return { ok: clean };
}

/* ---------------- star / resolve ---------------- */

export async function flagLeadsAction(leadIds: number[], op: "star" | "unstar" | "resolve" | "reopen", note = "") {
  const me = await requireMe();
  const { setFlags } = await import("@/lib/server");
  const n = await setFlags(me, leadIds, op, note);
  revalidatePath("/");
  revalidatePath("/leads");
  for (const id of leadIds.slice(0, 20)) revalidatePath(`/leads/${id}`);
  return { changed: n };
}

/* ---------------- WhatsApp ---------------- */

/** A signed link to one notice's PDF (valid 30 days), for sending as a link on WhatsApp. */
export async function noticeShareLink(noticeId: number): Promise<{ path?: string; error?: string }> {
  const me = await requireMe();
  const { noticeLetter } = await import("@/lib/notices");
  const r = await noticeLetter(noticeId);
  if (!r || !canSeeBeat(me, r.lead.beatId)) return { error: "Notice not found." };
  const { signNoticeToken } = await import("@/lib/share");
  return { path: `/n/${await signNoticeToken(noticeId)}` };
}

/** Record that a notice was sent on WhatsApp (and optionally keep a new number on the business). */
export async function logWhatsAppSend(input: { leadId: number; noticeId: number; phone: string; method: "pdf" | "link"; savePhone: boolean }) {
  const me = await requireMe();
  const { noticeLetter } = await import("@/lib/notices");
  const r = await noticeLetter(input.noticeId);
  if (!r || r.lead.id !== input.leadId || !canSeeBeat(me, r.lead.beatId)) return { error: "Notice not found." };
  const label = (await import("@/lib/constants")).letterOf(r.notice.type)?.label ?? "Notice";
  await db.insert(activities).values({
    leadId: input.leadId, userId: me.id, kind: "whatsapp", outcome: "Notice sent on WhatsApp",
    note: `${label}, Ref ${r.notice.refNo}: ${input.method === "pdf" ? "PDF" : "link"} sent to ${input.phone}`,
    meta: { noticeId: input.noticeId, phone: input.phone, method: input.method },
  });
  if (input.savePhone && input.phone && !r.lead.phones.replace(/\D/g, "").includes(input.phone.replace(/\D/g, "").slice(-10))) {
    await applyPatch(me, input.leadId, { phones: [r.lead.phones, input.phone].filter(Boolean).join(", ") });
  }
  revalidatePath(`/leads/${input.leadId}`);
  return { ok: true };
}

/** Keep (or clear, with "") the officer's own WhatsApp message for notices. */
export async function saveWaMessage(text: string) {
  const me = await requireMe();
  const { DEFAULT_WA } = await import("@/lib/waMessage");
  const t = text.replace(/\r/g, "").trim().slice(0, 2000);
  await db.update(users).set({ waMessage: !t || t === DEFAULT_WA ? null : t }).where(eq(users.id, me.id));
  revalidatePath("/settings");
  return { ok: true };
}

/** Turn the PIN check before signing notices on or off (saved straight away). */
export async function setPinRequired(on: boolean) {
  const me = await requireMe();
  await db.update(users).set({ pinRequired: on }).where(eq(users.id, me.id));
  revalidatePath("/settings");
  return { ok: true };
}
