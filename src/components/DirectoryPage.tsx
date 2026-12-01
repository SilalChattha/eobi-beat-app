"use client";
import { DirectoryCheck, DirectoryUpload } from "./DirectoryTools";
import { LiveCheckList, useLiveChecks } from "./LiveChecks";

type Region = Parameters<typeof DirectoryUpload>[0]["regions"][number];

export function DirectoryPage({ regions, cbaOnline }: { regions: Region[]; cbaOnline: boolean }) {
  const { checks, ask } = useLiveChecks();
  const has = regions.some((r) => r.active);
  return (
    <div className="flex flex-col gap-4 px-5 pb-10 lg:max-w-2xl lg:px-0">
      <DirectoryCheck hasDirectory={has} onLive={(n) => void ask(n)} />
      <LiveCheckList checks={checks} helperOnline={cbaOnline} />
      <DirectoryUpload regions={regions} />
      <p className="text-[12px] leading-snug text-muted">
        The directory is a snapshot: a business registered after it was exported won't show. For the latest, use
        &ldquo;Check live in CBA&rdquo;, which runs on an office PC with the Beat App helper on the EOBI network{cbaOnline ? " (one is on now)" : ""}.
      </p>
    </div>
  );
}
