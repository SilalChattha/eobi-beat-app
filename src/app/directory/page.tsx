import { requireMe } from "@/lib/session";
import { activeImports, myOffices } from "@/lib/directory";
import { helperStatus } from "@/lib/helper";
import { Shell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { DirectoryPage } from "@/components/DirectoryPage";

export const dynamic = "force-dynamic";

export default async function Directory() {
  const me = await requireMe();
  const offs = await myOffices(me);
  const act = await activeImports(offs.map((o) => o.id));
  const hs = await helperStatus();
  const regions = offs.map((o) => {
    const a = act.find((x) => x.officeId === o.id);
    return { ...o, active: a ? { total: a.total, added: a.added, removed: a.removed, at: a.createdAt.toISOString(), by: a.by, fileName: a.fileName } : null };
  });
  return (
    <Shell>
      <PageHeader title="Registration check" back="/more" sub="Is this business already registered with EOBI?" />
      <DirectoryPage regions={regions} cbaOnline={hs.cbaOnline} />
    </Shell>
  );
}
