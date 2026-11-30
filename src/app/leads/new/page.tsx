import { requireMe } from "@/lib/session";
import { campaignsFor } from "@/lib/server";
import { Shell } from "@/components/AppShell";
import { PageHeader, Empty } from "@/components/ui";
import { NewLeadForm } from "@/components/NewLeadForm";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function NewLead() {
  const me = await requireMe();
  const camps = await campaignsFor(me);
  return (
    <Shell width="narrow">
      <PageHeader title="Add a business" sub="Only the name is required" back="/leads" />
      {camps.length ? <NewLeadForm campaigns={camps.map((c) => ({ id: c.id, name: c.name }))} /> : <Empty title="No list yet" body="Create a list first by importing a file." action={<Link href="/import" className="btn btn-primary mt-2">Import a list</Link>} />}
    </Shell>
  );
}
