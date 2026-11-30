import Link from "next/link";
import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { getMe } from "@/lib/session";
import { AuthCard } from "@/components/forms/AuthCard";
import { LoginForm } from "@/components/forms/LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getMe()) redirect("/");
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.users);
  if (n === 0) redirect("/setup");
  return (
    <AuthCard title="Beat App" sub="EOBI field lead tracking">
      <LoginForm />
      <p className="mt-4 text-center text-xs text-muted">New officer? Ask your admin for an invite link. <Link className="text-brand" href="/login">Refresh</Link></p>
    </AuthCard>
  );
}
