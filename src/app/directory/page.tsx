import { requireMe } from "@/lib/session";
import { myOffices } from "@/lib/directory";
import { directoryStatus, foundInCba, regionsSeen } from "@/lib/eobi";
import { helperStatus } from "@/lib/helper";
import { Shell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui";
import { DirectoryPage } from "@/components/DirectoryPage";

export const dynamic = "force-dynamic";

export default async function Directory() {
  const me = await requireMe();
  const [offs, st, found, regions, hs] = await Promise.all([myOffices(me), directoryStatus(), foundInCba(me), regionsSeen(), helperStatus()]);
  const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);
  return (
    <Shell>
      <PageHeader title="EOBI directory" back="/more" sub="Every employer registered with EOBI, kept up to date from CBA" />
      <DirectoryPage
        isAdmin={me.role === "admin"}
        status={{
          total: st.total, ours: st.ours,
          lastDone: st.lastDone ? { ...st.lastDone, startedAt: iso(st.lastDone.startedAt)!, finishedAt: iso(st.lastDone.finishedAt) } : null,
          running: st.running ? { ...st.running, startedAt: iso(st.running.startedAt)!, finishedAt: null } : null,
          history: st.history.map((h) => ({ ...h, startedAt: iso(h.startedAt)!, finishedAt: iso(h.finishedAt) })),
        }}
        found={found.map((f) => ({ ...f, foundAt: f.foundAt.toISOString() }))}
        offices={offs.map((o) => ({ id: o.id, name: o.name, code: o.code, cbaRegions: o.cbaRegions ?? [] }))}
        regions={regions}
        helpers={hs.online.map((h) => ({ name: h.name, cba: h.cbaReachable, version: h.version }))}
        cbaOnline={hs.cbaOnline}
      />
    </Shell>
  );
}
