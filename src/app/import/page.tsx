import { requireMe } from "@/lib/session";
import { myBeats } from "@/lib/server";
import { ImportWizard } from "@/components/ImportWizard";
import { PageHeader } from "@/components/ui";
import { Shell } from "@/components/AppShell";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  const me = await requireMe();
  const beats = await myBeats(me);
  return (
    <Shell width="narrow">
      <PageHeader title="Import a list" back="/more" />
      <ImportWizard beats={beats.map((b) => ({ id: b.id, name: b.name }))} />
    </Shell>
  );
}
