import { requireMe } from "@/lib/session";
import { planBatch } from "@/lib/notices";
import { defaultFooter, officesForLeads, teamFor } from "@/lib/server";
import { BulkReview } from "@/components/BulkReview";
import { todayPK } from "@/lib/dates";
import { Shell } from "@/components/AppShell";

export const dynamic = "force-dynamic";

export default async function NewBatch({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  const me = await requireMe();
  const ids = ((await searchParams).ids ?? "").split(",").map(Number).filter(Boolean);
  const [plan, team] = await Promise.all([planBatch(me, ids), teamFor(me)]);
  const foot = defaultFooter(me);
  const regions = await officesForLeads(ids);
  const office = regions.length === 1 ? regions[0] : undefined;
  return (
    <Shell bottomNav={false}>
    <BulkReview
      leadIds={ids}
      initialPlan={plan}
      today={todayPK()}
      nextRef={office?.nextRef ?? 1}
      refPrefix={office?.refPrefix ?? ""}
      officeName={office?.name ?? (regions.length > 1 ? `${regions.length} regions selected — make one batch per region` : "No region")}
      me={{ hasSignature: !!me.signatureDataUrl, hasPin: !!me.pinHash && me.pinRequired, footerName: foot.name, footerCell: foot.cell, showFooter: me.showFooter }}
      team={team}
    />
    </Shell>
  );
}
