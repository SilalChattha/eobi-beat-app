import { NextResponse, type NextRequest } from "next/server";
import { jwtVerify } from "jose";

const PUBLIC = ["/n/", "/api/helper/", "/api/ping", "/login", "/invite", "/setup", "/manifest.webmanifest", "/sw.js", "/icons", "/eobi-logo.png", "/apple-touch-icon.png", "/favicon.ico", "/offline"];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((p) => pathname.startsWith(p))) return NextResponse.next();
  const token = req.cookies.get("beat_session")?.value;
  if (token) {
    try {
      await jwtVerify(token, new TextEncoder().encode(process.env.AUTH_SECRET || "dev-secret-change-me"));
      return NextResponse.next();
    } catch {}
  }
  if (pathname.startsWith("/api")) return NextResponse.json({ error: "Signed out" }, { status: 401 });
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
