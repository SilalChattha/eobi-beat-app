import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { AuthCard } from "@/components/forms/AuthCard";
import { SetupForm } from "@/components/forms/SetupForm";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.users);
  if (n > 0) redirect("/login");
  return (
    <AuthCard title="Set up Beat App" sub="One-time setup. You can change all of this later.">
      <SetupForm />
    </AuthCard>
  );
}
