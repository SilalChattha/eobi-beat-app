import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { AuthCard } from "@/components/forms/AuthCard";
import { AcceptInviteForm } from "@/components/forms/InviteForm";

export const dynamic = "force-dynamic";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [inv] = await db.select().from(schema.invites).where(eq(schema.invites.token, token));
  if (!inv || inv.usedAt || inv.expiresAt < new Date()) {
    return <AuthCard title="Invite expired" sub="Ask your admin for a new invite link."><p className="text-sm text-muted">Invite links work once and last 7 days.</p></AuthCard>;
  }
  return (
    <AuthCard title={`Welcome, ${inv.name.split(" ")[0]}`} sub="Set your password to join your beat.">
      <AcceptInviteForm token={token} email={inv.email} />
    </AuthCard>
  );
}
