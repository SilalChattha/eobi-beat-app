import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireMe } from "@/lib/session";
import { planBatch } from "@/lib/notices";
import { BulkReview } from "@/components/BulkReview";
import { todayPK } from "@/lib/dates";
import { Shell } from "@/components/AppShell";

export const dynamic = "force-dynamic";

export default async function NewBatch({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  const me = await requireMe();
  const ids = ((await searchParams).ids ?? "").split(",").map(Number).filter(Boolean);
  const plan = await planBatch(me, ids);
  const [office] = me.officeId ? await db.select().from(schema.offices).where(eq(schema.offices.id, me.officeId)) : [];
  return (
    <Shell bottomNav={false}>
    <BulkReview
      leadIds={ids}
      initialPlan={plan}
      today={todayPK()}
      nextRef={office?.nextRef ?? 1}
      refPrefix={office?.refPrefix ?? ""}
      officeName={office?.name ?? "No office set"}
      me={{ name: me.name, phone: me.phone ?? "", hasSignature: !!me.signatureDataUrl, hasPin: !!me.pinHash }}
    />
    </Shell>
  );
}
