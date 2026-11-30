"use server";

import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import { and, eq, sql } from "drizzle-orm";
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
  if (!u || !(await bcrypt.compare(password, u.passwordHash))) return { error: "Email or password is wrong." };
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
  if (!inv || inv.usedAt || inv.expiresAt < new Date()) return { error: "This invite link has expired or was already used. Ask for a new one." };
  const [existing] = await db.select().from(users).where(eq(users.email, inv.email));
  if (existing) return { error: "An account with this email already exists. Sign in instead." };
  const [inviter] = await db.select().from(users).where(eq(users.id, inv.createdBy));
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  const [u] = await db.insert(users).values({
    name: inv.name, email: inv.email, phone: phone || null, passwordHash: await bcrypt.hash(password, 10), role: inv.role,
    color: USER_COLORS[n % USER_COLORS.length], officeId: inviter?.officeId ?? null,
  }).returning();
  if (inv.beatId) await db.insert(beatMembers).values({ beatId: inv.beatId, userId: u.id }).onConflictDoNothing();
  await db.update(invites).set({ usedAt: new Date() }).where(eq(invites.token, token));
  await createSession(u.id);
  redirect("/");
}

/* ---------------- admin ---------------- */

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

export async function createBeat(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireAdmin();
  const name = String(form.get("name") || "").trim();
  if (!name) return { error: "Name the beat." };
  const [b] = await db.insert(beats).values({ officeId: me.officeId!, name }).returning();
  await db.insert(beatMembers).values({ beatId: b.id, userId: me.id });
  revalidatePath("/admin");
  return { ok: "Beat added." };
}

export async function setMembership(beatId: number, userId: number, member: boolean) {
  await requireAdmin();
  if (member) await db.insert(beatMembers).values({ beatId, userId }).onConflictDoNothing();
  else await db.delete(beatMembers).where(and(eq(beatMembers.beatId, beatId), eq(beatMembers.userId, userId)));
  revalidatePath("/admin");
}

export async function updateOffice(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireAdmin();
  const parsed = z.object({
    name: z.string().min(2), addressLines: z.string().min(2), phone: z.string().min(3), refPrefix: z.string().min(2),
    nextRef: z.coerce.number().int().min(1), templateSet: z.enum(["lahore", "karimabad"]), signatoryDefault: z.string().min(2),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Check the office fields." };
  await db.update(offices).set(parsed.data).where(eq(offices.id, me.officeId!));
  revalidatePath("/admin");
  return { ok: "Office settings saved." };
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
