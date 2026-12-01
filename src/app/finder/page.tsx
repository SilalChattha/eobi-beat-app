import { eq } from "drizzle-orm";
import { schema } from "@/db";
import { jobViews } from "@/lib/finderData";
import { requireMe } from "@/lib/session";
import { helperStatus } from "@/lib/helper";
import { Shell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { FinderHome } from "@/components/FinderHome";

export const dynamic = "force-dynamic";

export default async function Finder() {
  const me = await requireMe();
  const [list, hs] = await Promise.all([jobViews(me.role === "admin" ? undefined : eq(schema.finderJobs.createdBy, me.id)), helperStatus()]);
  return (
    <Shell>
      <PageHeader title="Lead Finder" back="/more" sub="Find businesses on Google Maps and check them against CBA" />
      <FinderHome jobs={list} helper={{ online: hs.onlineCount, cba: hs.cbaOnline, any: hs.all.length > 0 }} />
    </Shell>
  );
}
