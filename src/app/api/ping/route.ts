/** Tiny reply used by phones to tell a real connection from "has signal but nothing gets through". */
export const dynamic = "force-dynamic";
export function GET() {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
