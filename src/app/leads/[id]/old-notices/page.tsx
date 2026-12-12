import { notFound } from "next/navigation";
import { requireMe } from "@/lib/session";
import { planBackfill } from "@/lib/backfill";
import { footerDefaults, teamFor } from "@/lib/server";
import { Shell } from "@/components/AppShell";
import { OldNotices } from "@/components/OldNotices";

export const dynamic = "force-dynamic";

export default async function OldNoticesPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireMe();
  const { id } = await params;
  let plan;
  try { plan = await planBackfill(me, Number(id)); } catch { notFound(); }
  const team = await teamFor(me);
  return (
    <Shell bottomNav={false}>
      <OldNotices plan={plan} reprint={{ hasSignature: !!me.signatureDataUrl, ...footerDefaults(me), team }} />
    </Shell>
  );
}
