import "server-only";
import { SignJWT, jwtVerify } from "jose";

const key = () => new TextEncoder().encode(process.env.AUTH_SECRET || "dev-secret-change-me");
export const SHARE_DAYS = 30;

/** A signed, expiring token for one notice's PDF, so the recipient can open it without an account. */
export async function signNoticeToken(noticeId: number) {
  return new SignJWT({ nid: noticeId, p: "notice" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${SHARE_DAYS}d`).sign(key());
}

export async function verifyNoticeToken(token: string): Promise<number | null> {
  try {
    const { payload } = await jwtVerify(token, key());
    return payload.p === "notice" && typeof payload.nid === "number" ? payload.nid : null;
  } catch {
    return null;
  }
}
