import { NextResponse } from "next/server";
import { getMe } from "@/lib/session";
import { nearData } from "@/lib/geo";

export const dynamic = "force-dynamic";

/** Every business on my beats with its position (the phone works out distances itself). */
export async function GET() {
  const me = await getMe();
  if (!me) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  return NextResponse.json(await nearData(me), { headers: { "Cache-Control": "no-store" } });
}
