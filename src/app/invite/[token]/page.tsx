import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { AuthCard } from "@/components/forms/AuthCard";
import { AcceptInviteForm } from "@/components/forms/InviteForm";

export const dynamic = "force-dynamic";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [inv] = await db.select().from(schema.invites).where(eq(schema.invites.token, token));
  if (!inv || inv.usedAt || inv.expiresAt < new Date()) {
    return <AuthCard title="This link has expired" sub="Ask your admin for a new link."><p className="text-sm text-muted">Invite links work once and last 7 days; password reset links last 2 days.</p></AuthCard>;
  }
  const reset = inv.role === "reset";
  return (
    <AuthCard title={reset ? `New password for ${inv.name.split(" ")[0]}` : `Welcome, ${inv.name.split(" ")[0]}`} sub={reset ? "Choose a new password to sign in." : "Set your password to join your beat."}>
      <AcceptInviteForm token={token} email={inv.email} reset={reset} />
    </AuthCard>
  );
}
