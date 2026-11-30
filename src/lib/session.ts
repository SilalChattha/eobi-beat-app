import "server-only";
import { cache } from "react";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";

const COOKIE = "beat_session";
const key = () => new TextEncoder().encode(process.env.AUTH_SECRET || "dev-secret-change-me");

export async function createSession(userId: number) {
  const token = await new SignJWT({ uid: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("60d")
    .sign(key());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 60,
  });
}

export async function destroySession() {
  (await cookies()).delete(COOKIE);
}

export async function sessionUserId(): Promise<number | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key());
    return typeof payload.uid === "number" ? payload.uid : null;
  } catch {
    return null;
  }
}

export type Me = typeof schema.users.$inferSelect & { beatIds: number[] };

export const getMe = cache(async function getMe(): Promise<Me | null> {
  const uid = await sessionUserId();
  if (!uid) return null;
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, uid));
  if (!u) return null;
  let beatIds: number[];
  if (u.role === "admin") {
    beatIds = (await db.select({ id: schema.beats.id }).from(schema.beats)).map((b) => b.id);
  } else {
    beatIds = (await db.select({ id: schema.beatMembers.beatId }).from(schema.beatMembers).where(eq(schema.beatMembers.userId, u.id))).map((b) => b.id);
  }
  return { ...u, beatIds };
});

export async function requireMe(): Promise<Me> {
  const me = await getMe();
  if (!me) redirect("/login");
  return me;
}

export async function requireAdmin(): Promise<Me> {
  const me = await requireMe();
  if (me.role !== "admin") redirect("/");
  return me;
}

export function canSeeBeat(me: Me, beatId: number) {
  return me.role === "admin" || me.beatIds.includes(beatId);
}
